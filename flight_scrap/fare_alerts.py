"""依收件設定與查價條件登記票價通知，避免同一條件重複通知。"""

import json
import sqlite3
from time import time
from uuid import uuid4

from .common import DEFAULT_DESTINATION, DEFAULT_ORIGIN
from .database import open_database


ALERT_CLAIM_SECONDS = 120


class NotificationError(Exception):
    pass


# compose 依 (航空代號, 顯示名稱, 報價) 組出通知內容，再交給 send 寄出。
def send_fare_alerts(itinerary, budget, alert_fares, destination_key, send, compose):
    # 通知去重鍵包含收件設定、航空、行程與預算。
    trip = [
        itinerary.departure.isoformat(), itinerary.return_date.isoformat() if itinerary.return_date else "",
        itinerary.adults, budget,
    ]
    route = (itinerary.origin, itinerary.destination)
    if route != (DEFAULT_ORIGIN, DEFAULT_DESTINATION):
        # 原有通知去重鍵代表桃園飛東京成田。
        trip.extend(route)
    claim_token = uuid4().hex
    pending = []
    # 先在短交易內登記送出權，讓同一通知在等待通知服務回應時不會重複發送。
    with open_database() as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        now = time()
        for airline, name, fare in alert_fares:
            target = json.dumps([destination_key, airline, *trip])
            if fare.twd >= budget:
                connection.execute("""
                    DELETE FROM active_alerts WHERE target = ? AND (claim_token IS NULL OR claim_until <= ?)
                """, (target, now))
                # 通知仍在傳送時保留送出權，結束後再開放下次通知。
                connection.execute("UPDATE active_alerts SET rearmed = 1 WHERE target = ?", (target,))
                continue
            claimed = connection.execute("""
                INSERT INTO active_alerts(target, claim_token, claim_until) VALUES (?, ?, ?)
                ON CONFLICT(target) DO UPDATE SET
                    claim_token = excluded.claim_token, claim_until = excluded.claim_until, rearmed = 0
                WHERE active_alerts.claim_until <= ?
            """, (target, claim_token, now + ALERT_CLAIM_SECONDS, now)).rowcount
            if claimed:
                pending.append((airline, name, fare))

    # 先結束資料庫交易才送出通知，其他功能可繼續寫入主庫。
    if not pending:
        return False
    try:
        send(compose(itinerary, budget, pending))
    # 發送失敗時釋放這一批的送出權，讓下次查價可以重試。
    except (NotificationError, OSError, sqlite3.Error):
        with open_database() as connection, connection:
            connection.execute("DELETE FROM active_alerts WHERE claim_token = ?", (claim_token,))
        raise

    with open_database() as connection, connection:
        connection.execute("DELETE FROM active_alerts WHERE claim_token = ? AND rearmed = 1", (claim_token,))
        connection.execute("""
            UPDATE active_alerts SET claim_token = NULL, claim_until = NULL WHERE claim_token = ?
        """, (claim_token,))
    return True


