# 管理查價間隔與各家航空的冷卻期限，讓多個入口共用相同狀態。

from email.utils import parsedate_to_datetime
from math import ceil, isfinite
from time import sleep, time

from .database import DATABASE_PATH, open_database


SEARCH_INTERVAL = 20
DEFAULT_BLOCK_INTERVAL = 30 * 60
# 個別來源需要不同冷卻時間時登記在這裡，其餘使用預設值。
BLOCK_INTERVALS = {}
GLOBAL_SLOT = "_all_airlines"


# Retry-After 支援秒數與 HTTP 日期，統一換成剩餘秒數。
def retry_delay(value, now):
    if not value:
        return 0
    value = value.strip()
    try:
        delay = float(value) if value.isdecimal() else parsedate_to_datetime(value).timestamp() - now
        return max(0, delay) if isfinite(delay) else 0
    except (ValueError, TypeError, OverflowError, OSError):
        return 0


class CrawlPacer:
    def __init__(self, path=DATABASE_PATH):
        self.path = path

    # 同一項目保留較晚的期限，既有冷卻不會被提早結束。
    def set_deadline(self, connection, slot, available_at):
        connection.execute("""
            INSERT INTO next_search (slot, available_at) VALUES (?, ?)
            ON CONFLICT(slot) DO UPDATE
            SET available_at = MAX(next_search.available_at, excluded.available_at)
        """, (slot, available_at))

    # 用短交易同時檢查並更新全站查價間隔，避免多個程序同時通過。
    def reserve(self, airline):
        with open_database(self.path) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            now = time()
            deadlines = dict(connection.execute(
                "SELECT slot, available_at FROM next_search WHERE slot IN (?, ?)",
                (airline, GLOBAL_SLOT),
            ))
            site_wait = ceil(max(0, deadlines.get(airline, 0) - now))
            global_wait = ceil(max(0, deadlines.get(GLOBAL_SLOT, 0) - now))
            if site_wait or global_wait:
                return site_wait, global_wait
            self.set_deadline(connection, GLOBAL_SLOT, now + SEARCH_INTERVAL)
            return 0, 0

    # 429 有可用的 Retry-After 就採用官網等待時間，否則使用預設冷卻。
    def hold(self, airline, retry_after=None, *, status=None):
        now = time()
        duration = retry_delay(retry_after, now)
        if status != 429 or not duration:
            duration = max(BLOCK_INTERVALS.get(airline, DEFAULT_BLOCK_INTERVAL), duration)
        with open_database(self.path) as connection, connection:
            self.set_deadline(connection, airline, now + duration)
        return ceil(duration)

    # 航空冷卻時直接回報。只有全站間隔尚未到期時才等候。
    def wait_for_turn(self, airline, on_wait):
        while True:
            site_wait, global_wait = self.reserve(airline)
            if site_wait:
                return site_wait
            if not global_wait:
                return 0
            on_wait(global_wait)
            sleep(global_wait)
