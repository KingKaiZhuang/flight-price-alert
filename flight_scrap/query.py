# 依序查詢各家航空，協調跨程序鎖、網站節流和票價歷史。

import sqlite3
from contextlib import closing
from dataclasses import asdict
from datetime import datetime

from playwright.sync_api import Error as BrowserError

from .airlines import starlux, tigerair
from .common import TAIPEI, AccessBlocked, NoDirectFlights, SearchError, UnsupportedRoute, lowest_confirmed
from .database import QUERY_LOCK_PATH, open_database
from .history import last_confirmed_fare, recent_fares, record_check
from .nonstop_routes import confirmed_no_nonstop
from .pacing import CrawlPacer
from .query_logs import QueryLog
from .sources import enabled_sources


# 星宇使用共用查價設定，虎航專用瀏覽器只供綁定帳號使用。
AIRLINES = {
    "starlux": ("星宇航空", starlux),
    "tigerair": ("台灣虎航", tigerair),
}
STANDARD_AIRLINES = ("starlux",)
CACHE_SECONDS = 90


# 依網頁的來源開關挑出要查詢的網站，保留上方的查詢順序。
def available_airlines(user_id=None):
    return tuple(AIRLINES) if tigerair.can_use_member_profile(user_id) else STANDARD_AIRLINES


def enabled_airlines(user_id=None):
    return enabled_sources(available_airlines(user_id))


def query_fares(itinerary, budget, airlines, emit, *, user_id=None):
    if user_id is None:
        return run_query(itinerary, budget, airlines, emit, user_id=user_id)

    log = QueryLog(user_id)
    dates = f"{itinerary.departure} ～ {itinerary.return_date}" if itinerary.return_date else str(itinerary.departure)
    log.record("查詢", "started", f"{itinerary.origin} → {itinerary.destination}｜{dates}｜{itinerary.adults} 位成人")

    def report(event):
        log.event(event)
        emit(event)

    try:
        completed = run_query(itinerary, budget, airlines, report, user_id=user_id)
    except (OSError, sqlite3.Error, BrowserError, SearchError):
        log.record("查詢", "error", "查詢中斷。")
        raise
    kind = "finished" if completed else "error"
    log.record("查詢", kind, f"本輪結束，完成 {completed}/{len(airlines)} 個來源。")
    return completed


def run_query(itinerary, budget, airlines, emit, *, user_id=None):
    if confirmed_no_nonstop(itinerary.origin, itinerary.destination):
        # 已確認無定期直飛時，可以在開啟瀏覽器前回報結果。
        for key in airlines:
            emit({
                "type": "no_direct", "airline": key, "name": AIRLINES[key][0],
                "message": "依目前的定期航線資料，這兩座機場之間沒有直飛班次。",
            })
        return 0

    try:
        QUERY_LOCK_PATH.parent.mkdir(parents=True, exist_ok=True)
        # 查價鎖使用獨立檔案，整輪查詢期間仍能寫入主資料庫。
        lock = sqlite3.connect(QUERY_LOCK_PATH, timeout=0)
    except (OSError, sqlite3.Error):
        emit({"type": "fatal", "message": "節流紀錄無法使用，本次停止查詢。"})
        return 0

    # 連線離開時釋放查價鎖，讓其他入口可以查詢。
    with closing(lock):
        try:
            lock.execute("BEGIN IMMEDIATE")
        except sqlite3.Error as error:
            busy = getattr(error, "sqlite_errorcode", None) == 5 or str(error) == "database is locked"
            message = "已有一筆查詢進行中，本次查詢已略過。" if busy else "節流紀錄無法使用，本次停止查詢。"
            emit({"type": "fatal", "message": message})
            return 0
        return query_airlines(itinerary, budget, airlines, emit, CrawlPacer(), user_id=user_id)


def report_unavailable(emit, event, itinerary, path, user_id):
    # 將歷史報價附在暫停或失敗事件中，避免被當成本輪查價結果。
    try:
        with open_database(path) as connection:
            previous = last_confirmed_fare(connection, event["airline"], itinerary, user_id=user_id)
    except (OSError, sqlite3.Error):
        previous = None
    if previous is not None:
        event["lastConfirmedFare"] = previous
    emit(event)


def record_tigerair_cards(itinerary, budget, cards, complete, user_id):
    """將虎航卡片價寫入票價走勢，回傳需要顯示給使用者的提醒。"""
    if not complete:
        # 只讀到部分航班時，最低價可能有誤，不列入走勢。
        return "已達捲動上限，以下為已讀到的航班，本次未存入票價走勢。"
    fares = tigerair.card_fares(cards)
    if not fares and any(not card.sold_out for card in cards):
        return "未取得可辨識的新台幣或日圓票價，本次未存入票價走勢。"
    # 卡片價未核對含稅總價，因此存入參考價欄位，與含稅走勢分開。
    display = min((fare for fare in fares if fare.currency == "TWD"), key=lambda fare: fare.amount, default=None)
    try:
        record_check("tigerair", itinerary, budget, None, display, datetime.now(TAIPEI), fares=fares, user_id=user_id)
    except (OSError, sqlite3.Error):
        return "本次結果已取得，歷史紀錄寫入失敗。"
    return None


def query_airlines(itinerary, budget, airlines, emit, pacer, *, user_id=None):
    completed = 0
    for key in airlines:
        name, provider = AIRLINES[key]
        if provider is tigerair:
            if not tigerair.can_use_member_profile(user_id):
                emit({"type": "unsupported", "airline": key, "name": name, "message": "這個帳號未綁定虎航專用瀏覽器。"})
                continue
            if itinerary.return_date or itinerary.adults != 1:
                emit({"type": "unsupported", "airline": key, "name": name, "message": "虎航目前支援單程、1 位成人。"})
                continue
        def report_wait(seconds):
            emit({"type": "waiting", "airline": key, "name": name, "seconds": seconds})

        try:
            # 只有星宇使用近期快取，虎航每次都重新查詢。
            cached = recent_fares(
                key, itinerary, datetime.now(TAIPEI), CACHE_SECONDS, pacer.path, user_id=user_id,
            ) if provider is starlux else None
            if cached is not None:
                checked_at, fares = cached
                emit({
                    "type": "result", "airline": key, "name": name, "fares": fares,
                    "checkedAt": checked_at, "previousTwd": None, "warning": None, "cached": True,
                })
                completed += 1
                continue
            cooldown = pacer.wait_for_turn(key, report_wait)
        except (OSError, sqlite3.Error):
            emit({"type": "fatal", "message": "節流紀錄無法使用，本次停止查詢。"})
            return completed
        if cooldown:
            event = {"type": "cooldown", "airline": key, "name": name, "seconds": cooldown}
            report_unavailable(emit, event, itinerary, pacer.path, user_id)
            continue

        # 每家航空各自回報進度與結果，其中一家失敗時可繼續查下一家。
        def report_progress(message):
            emit({"type": "searching", "airline": key, "name": name, "message": message})

        report_progress(f"正在開啟 {name}…")
        no_direct = None
        try:
            if provider is tigerair:
                cards, complete = tigerair.search_one_way(itinerary, on_progress=report_progress)
                warning = record_tigerair_cards(itinerary, budget, cards, complete, user_id)
                emit({
                    "type": "tigerair_cards", "airline": key, "name": name,
                    "flights": [asdict(card) for card in cards],
                    "warning": warning,
                })
                completed += 1
                continue
            fares = provider.search_fares(itinerary, on_progress=report_progress)
        except NoDirectFlights as error:
            fares = []
            no_direct = str(error)
        except UnsupportedRoute as error:
            emit({"type": "unsupported", "airline": key, "name": name, "message": str(error)})
            continue
        # 收到拒絕存取後，保存該家航空的冷卻期限。
        except AccessBlocked as error:
            try:
                cooldown = pacer.hold(key, error.retry_after, status=error.status)
            except (OSError, sqlite3.Error):
                emit({"type": "fatal", "message": "冷卻期無法保存，本次停止查詢。"})
                return completed
            event = {"type": "error", "airline": key, "name": name, "message": str(error), "blocked": True}
            if cooldown:
                event["seconds"] = cooldown
            report_unavailable(emit, event, itinerary, pacer.path, user_id)
            continue
        except (SearchError, BrowserError, AssertionError) as error:
            if isinstance(error, SearchError):
                message = str(error)
            elif isinstance(error, AssertionError):
                message = f"{name}官網的表單或結果未通過核對。"
            else:
                message = f"{name}官網的瀏覽器操作未完成。"
            event = {"type": "error", "airline": key, "name": name, "message": message}
            report_unavailable(emit, event, itinerary, pacer.path, user_id)
            continue

        completed += 1
        checked_at = datetime.now(TAIPEI)
        cheapest = lowest_confirmed(fares)
        display = min((fare for fare in fares if fare.currency == "TWD"),
                      key=lambda fare: fare.amount, default=None) if cheapest is None else None
        previous = None
        warning = None
        # 取得票價後再寫入歷史，寫入失敗時仍把當次報價交給畫面。
        try:
            previous = record_check(key, itinerary, budget, cheapest, display, checked_at, fares=fares, user_id=user_id)
        except (OSError, sqlite3.Error):
            warning = "本次結果已取得，歷史紀錄寫入失敗。"
        event = {
            "airline": key, "name": name,
            "checkedAt": checked_at.isoformat(timespec="seconds"), "warning": warning,
        }
        if no_direct is not None:
            emit({"type": "no_direct", **event, "message": no_direct})
        else:
            emit({"type": "result", **event, "fares": fares, "previousTwd": previous})
    return completed
