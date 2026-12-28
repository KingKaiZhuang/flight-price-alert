"""依台北日期執行每日查價，並保存開始、完成和中斷狀態。"""

import sys
from datetime import datetime, timedelta
from functools import partial

from .common import DEFAULT_DESTINATION, DEFAULT_ORIGIN, TAIPEI, parse_budget, parse_itinerary, saved_route
from .database import DATABASE_PATH, open_database
from .query import AIRLINES, STANDARD_AIRLINES, query_fares
from .notifications import query_with_notifications
from .sources import disabled_sources


# 與 Windows 工作排程器的執行時限相同。
RUN_LIMIT = timedelta(minutes=15)


def schedule_airlines(airlines):
    # 舊排程未記錄來源，重新儲存前沿用原有星宇開關。
    if airlines is None:
        disabled = disabled_sources(STANDARD_AIRLINES)
        return tuple(key for key in STANDARD_AIRLINES if key not in disabled)
    if not isinstance(airlines, (list, tuple)) or not airlines or any(
        not isinstance(key, str) or key not in AIRLINES for key in airlines
    ) or len(set(airlines)) != len(airlines):
        raise ValueError("請至少選擇一家航空公司，且不可重複。")
    return tuple(key for key in AIRLINES if key in airlines)


def last_run(task, path=DATABASE_PATH):
    # 執行狀態依航線方向與行程日期比對，避免顯示其他行程的紀錄。
    origin, destination = saved_route(task)
    with open_database(path) as connection:
        row = connection.execute("""
            SELECT started_at, finished_at, completed, detail, airlines
            FROM runs WHERE departure = ? AND return_date = ? AND adults = ?
                AND origin = ? AND destination = ?
            ORDER BY day DESC LIMIT 1
        """, (task["departure"], task["returnDate"] or "", task["adults"], origin, destination)).fetchone()
    if not row:
        return None
    started, finished, completed, detail, sources = row
    # 超過執行時限且未記下結束時間時，標示為中斷。
    if finished is None and datetime.now(TAIPEI) - datetime.fromisoformat(started) > RUN_LIMIT:
        detail = "查詢中斷或超過執行時間。"
    return {"airlines": sources.split(",") if sources else None, "startedAt": started,
            "finishedAt": finished, "completed": completed, "detail": detail,
            "origin": origin, "destination": destination}


def run(departure, returning, adults, budget, path=DATABASE_PATH, *, origin=DEFAULT_ORIGIN, destination=DEFAULT_DESTINATION,
        user_id=None, airlines=None):
    try:
        itinerary = parse_itinerary(departure, returning, adults, origin, destination)
        budget_twd = parse_budget(budget)
        airlines = schedule_airlines(airlines)
        user_id = int(user_id) if user_id else None
    except ValueError:
        return 2

    start = datetime.now(TAIPEI)
    day = start.date().isoformat()
    with open_database(path) as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        # 先登記當天的執行權，讓重複觸發略過這一輪。
        claimed = connection.execute("""
            INSERT OR IGNORE INTO runs(day, departure, return_date, adults, started_at, origin, destination, airlines)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """, (day, departure, returning, itinerary.adults, start.isoformat(timespec="seconds"),
              itinerary.origin, itinerary.destination, ",".join(airlines))).rowcount
    if not claimed:
        return 0

    messages = []
    completed = 0

    def report(event):
        if event["type"] == "no_direct":
            messages.append(f"{event['name']}｜沒有直飛航班。{event['message']}")
            if event.get("warning"):
                messages.append(event["warning"])
        elif event["type"] in ("fatal", "error", "unsupported"):
            prefix = event.get("name")
            messages.append(f"{prefix}｜{event['message']}" if prefix else event["message"])
        elif event["type"] == "cooldown":
            messages.append(f"{event['name']}仍在冷卻，已略過。")
        elif event["type"] == "result" and event["warning"]:
            messages.append(f"{event['name']}｜{event['warning']}")
        elif event["type"] == "tigerair_cards":
            messages.append(f"{event['name']}｜取得 {len(event['flights'])} 筆航班。")
            if event.get("warning"):
                messages.append(event["warning"])
        elif event["type"] == "email":
            messages.append(event["message"])

    try:
        if airlines:
            completed = query_with_notifications(
                partial(query_fares, user_id=user_id), itinerary, budget_twd, airlines, report, user_id=user_id,
            )
        else:
            messages.append("目前未開啟可排程的查詢來源，本次已略過。")
    except Exception as error:
        messages.append(f"查詢中斷｜{type(error).__name__}")
        raise
    # 不論查價成功或中斷，都回寫結束時間與處理結果。
    finally:
        with open_database(path) as connection, connection:
            connection.execute("""
                UPDATE runs SET finished_at = ?, completed = ?, detail = ? WHERE day = ?
            """, (datetime.now(TAIPEI).isoformat(timespec="seconds"), completed, " ".join(messages) or None, day))
    return 0 if completed else 1


def main():
    args = sys.argv[1:]
    if len(args) not in (4, 6, 7, 8):
        return 2
    # 舊版排程沒有航線或帳號參數，分別使用預設航線及不寄送通知。
    origin, destination = args[4:6] or (DEFAULT_ORIGIN, DEFAULT_DESTINATION)
    user_id = args[6] if len(args) >= 7 and args[6] else None
    airlines = args[7].split(",") if len(args) == 8 else None
    return run(*args[:4], origin=origin, destination=destination, user_id=user_id, airlines=airlines)


if __name__ == "__main__":
    raise SystemExit(main())
