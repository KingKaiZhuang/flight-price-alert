"""保存登入帳號的查價進度，供本機 Log 頁面讀取。"""

import json
import sqlite3
import sys
from datetime import datetime

from .common import TAIPEI
from .database import open_database


MAX_ENTRIES = 300


class QueryLog:
    def __init__(self, user_id):
        self.user_id = user_id
        self.available = True

    def record(self, source, kind, message):
        if not self.available:
            return
        try:
            with open_database() as connection, connection:
                connection.execute(
                    "INSERT INTO query_logs(user_id, checked_at, source, kind, message) VALUES (?, ?, ?, ?, ?)",
                    (self.user_id, datetime.now(TAIPEI).isoformat(timespec="seconds"), source, kind, message),
                )
                # 只保留各帳號最近的紀錄，避免長期查詢造成持續累積。
                connection.execute("""
                    DELETE FROM query_logs
                    WHERE user_id = ? AND id <= (
                        SELECT id FROM query_logs WHERE user_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?
                    )
                """, (self.user_id, self.user_id, MAX_ENTRIES))
        except (OSError, sqlite3.Error):
            self.available = False
            print("本輪查價的 Log 無法保存。", file=sys.stderr)

    def event(self, event):
        kind = event["type"]
        source = event.get("name", "查詢")
        message = event.get("message")
        if kind == "waiting":
            message = f"等候 {event['seconds']} 秒後開始查詢。"
        elif kind == "cooldown":
            message = f"官網暫停查詢，剩餘 {event['seconds']} 秒。"
        elif kind == "result":
            origin = "使用近期快取" if event.get("cached") else "已完成票價核對"
            message = f"{origin}，取得 {len(event['fares'])} 筆報價。"
        elif kind == "tigerair_cards":
            message = f"已讀取 {len(event['flights'])} 筆虎航航班卡片。"
        if message:
            self.record(source, kind, message)
        if event.get("warning"):
            self.record(source, "warning", event["warning"])


def read_logs(user_id, path=None):
    database = open_database() if path is None else open_database(path)
    with database as connection:
        rows = connection.execute("""
            SELECT id, checked_at, source, kind, message
            FROM query_logs WHERE user_id = ? ORDER BY id DESC LIMIT ?
        """, (user_id, MAX_ENTRIES)).fetchall()
    return [
        {"id": entry_id, "checkedAt": stamp, "source": source, "kind": kind, "message": message}
        for entry_id, stamp, source, kind, message in rows
    ]


if __name__ == "__main__":
    print(json.dumps({"logs": read_logs(int(sys.argv[1]))}, ensure_ascii=False))
