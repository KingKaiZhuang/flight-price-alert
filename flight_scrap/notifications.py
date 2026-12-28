"""查價完成後依帳號的 Email 設定寄送票價通知，並回報整輪查價的通知結果。"""

import sqlite3

from .airlines.tigerair import FlightCard, card_fares
from .common import lowest_confirmed
from .fare_alerts import NotificationError
from .gmail import email_recipient, notify_email_fares


def lowest_tigerair_card(flights):
    """挑出虎航最低的新台幣卡片價，供預算提醒使用。"""
    fares = card_fares(FlightCard(**flight) for flight in flights)
    return min((fare for fare in fares if fare.currency == "TWD"), key=lambda fare: fare.amount, default=None)


def query_with_notifications(query_fares, itinerary, budget, airlines, emit, *, user_id=None):
    alert_fares = []

    # 分別保留各家最低新台幣報價，連同超過預算的結果交給通知去重流程。
    def report(event):
        cheapest = None
        if event["type"] == "result":
            cheapest = lowest_confirmed(event["fares"])
        elif event["type"] == "tigerair_cards":
            cheapest = lowest_tigerair_card(event["flights"])
        if cheapest is not None:
            alert_fares.append((event.get("airline", event["name"]), event["name"], cheapest))
        emit(event)

    completed = query_fares(itinerary, budget, airlines, report)
    if not alert_fares:
        return completed

    try:
        recipient = email_recipient(user_id)
        if recipient is None:
            # 沒有收件信箱時不寄信，只在有低於預算的票價時提醒設定方式。
            if not any(fare.twd is not None and fare.twd < budget for _, _, fare in alert_fares):
                return completed
            if user_id is None:
                raise NotificationError("這次查價沒有綁定 FlightScrap 帳號，請從網頁登入後查價或重新儲存每日排程。")
            raise NotificationError("請到帳號頁開啟 Email 通知。")
        # 即使沒有低於預算的報價也要登記，價格回升後才能重新開放下次通知。
        delivered = notify_email_fares(itinerary, budget, alert_fares, user_id=user_id, recipient=recipient)
    except NotificationError as error:
        emit({"type": "email", "sent": False, "message": f"Email 通知未送出｜{error}"})
    except (OSError, sqlite3.Error):
        emit({"type": "email", "sent": False, "message": "目前無法讀寫票價通知設定。"})
    else:
        if delivered:
            emit({"type": "email", "sent": True, "message": "已將低於預算的票價通知寄到登入信箱。"})
    return completed
