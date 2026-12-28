"""開啟 FlightScrap 主資料庫，並在首次使用時匯入舊版紀錄。"""

import sqlite3
from contextlib import closing, contextmanager

from .common import DEFAULT_DESTINATION, DEFAULT_ORIGIN
from .local_files import DATA_DIR


# 主資料庫存放資料，另一個 SQLite 檔案專供跨程序查價鎖使用。
DATABASE_PATH = DATA_DIR / "flightscrap.sqlite3"
QUERY_LOCK_PATH = DATA_DIR / "query_lock.sqlite3"
SCHEMA_VERSION = 7

ROUTE_DEFAULTS = {"origin": f"'{DEFAULT_ORIGIN}'", "destination": f"'{DEFAULT_DESTINATION}'"}
FARE_FIELDS = (
    "airline", "departure_date", "checked_at", "budget_twd", "lowest_fare_twd", "flight_number",
    "return_date", "adults", "lowest_display_twd", "display_flight_number", "fares_json",
    "origin", "destination",
)
FARE_DEFAULTS = {
    "budget_twd": "NULL", "return_date": "''", "adults": "1",
    "lowest_display_twd": "NULL", "display_flight_number": "NULL", "fares_json": "NULL",
    **ROUTE_DEFAULTS,
}
RUN_FIELDS = (
    "day", "departure", "return_date", "adults", "started_at", "finished_at",
    "completed", "detail", "origin", "destination",
)
SCHEMA = (
    """
    CREATE TABLE fare_checks (
        id INTEGER PRIMARY KEY, airline TEXT NOT NULL, departure_date TEXT NOT NULL,
        checked_at TEXT NOT NULL, budget_twd INTEGER, lowest_fare_twd INTEGER, flight_number TEXT,
        return_date TEXT NOT NULL, adults INTEGER NOT NULL, lowest_display_twd INTEGER,
        display_flight_number TEXT, fares_json TEXT, origin TEXT NOT NULL, destination TEXT NOT NULL
    )
    """,
    """
    CREATE INDEX fare_checks_itinerary ON fare_checks (
        airline, departure_date, return_date, adults, origin, destination, checked_at DESC, id DESC
    ) WHERE lowest_fare_twd IS NOT NULL
    """,
    "CREATE TABLE next_search (slot TEXT PRIMARY KEY, available_at REAL NOT NULL)",
    """
    CREATE TABLE runs (
        day TEXT PRIMARY KEY, departure TEXT NOT NULL, return_date TEXT NOT NULL, adults INTEGER NOT NULL,
        started_at TEXT NOT NULL, finished_at TEXT, completed INTEGER, detail TEXT,
        origin TEXT NOT NULL, destination TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE active_alerts (
        target TEXT PRIMARY KEY, claim_token TEXT, claim_until REAL,
        rearmed INTEGER NOT NULL DEFAULT 0
    )
    """,
)

USER_SCHEMA = (
    """
    CREATE TABLE users (
        id INTEGER PRIMARY KEY, google_subject TEXT NOT NULL UNIQUE,
        name TEXT, email TEXT, image_url TEXT,
        created_at TEXT NOT NULL, last_login_at TEXT NOT NULL
    )
    """,
    "ALTER TABLE fare_checks ADD COLUMN user_id INTEGER REFERENCES users(id)",
    "DROP INDEX fare_checks_itinerary",
    """
    CREATE INDEX fare_checks_itinerary ON fare_checks (
        user_id, airline, departure_date, return_date, adults, origin, destination, checked_at DESC, id DESC
    )
    """,
    "CREATE INDEX fare_checks_history ON fare_checks (user_id, checked_at DESC, id DESC)",
)


SLACK_LINK_SCHEMA = (
    """
    CREATE TABLE slack_links (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL, member_id TEXT NOT NULL,
        UNIQUE(workspace_id, member_id)
    )
    """,
    """
    CREATE TABLE slack_link_requests (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL, member_id TEXT NOT NULL, code_hash TEXT,
        sent_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
    )
    """,
    "CREATE INDEX slack_link_requests_recipient ON slack_link_requests (workspace_id, member_id, sent_at)",
)


EMAIL_SCHEMA = (
    "ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0 CHECK(email_verified IN (0, 1))",
    "ALTER TABLE users ADD COLUMN email_alerts INTEGER NOT NULL DEFAULT 0 CHECK(email_alerts IN (0, 1))",
    # 舊帳號的信箱來自 Google 登入。由 Google 管理的 Gmail 地址可直接使用。
    "UPDATE users SET email_verified = 1 WHERE lower(email) LIKE '%@gmail.com'",
)


QUERY_LOG_SCHEMA = (
    """
    CREATE TABLE query_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        checked_at TEXT NOT NULL,
        source TEXT NOT NULL,
        kind TEXT NOT NULL,
        message TEXT NOT NULL
    )
    """,
    "CREATE INDEX query_logs_user ON query_logs (user_id, id DESC)",
)


# 以唯讀方式開啟舊檔，必要時替早期版本缺少的欄位補上預設值。
def copy_rows(connection, source, table, fields, *, target=None, defaults=None, order=""):
    if not source.is_file():
        return
    defaults = defaults or {}
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True, timeout=10)) as previous:
        columns = {row[1] for row in previous.execute(f"PRAGMA table_info({table})")}
        if not columns:
            if previous.execute("SELECT 1 FROM sqlite_schema WHERE type = 'table' LIMIT 1").fetchone():
                raise sqlite3.DatabaseError(f"找不到 {source.name} 中的 {table} 資料表。")
            return
        if any(field not in columns and field not in defaults for field in fields):
            raise sqlite3.DatabaseError(f"{source.name} 中的 {table} 資料表欄位不完整。")
        values = [field if field in columns else defaults[field] for field in fields]
        rows = previous.execute(f"SELECT {', '.join(values)} FROM {table}{order}")
        placeholders = ", ".join("?" for _ in fields)
        connection.executemany(
            f"INSERT INTO {target or table} ({', '.join(fields)}) VALUES ({placeholders})", rows,
        )


def import_previous(connection, data_dir):
    # 先匯入舊版紀錄。同一查詢時間有多筆資料時，優先取用新版紀錄。
    copy_rows(
        connection, data_dir.parent / "starlux_history.sqlite3", "checks", FARE_FIELDS,
        target="fare_checks", defaults={**FARE_DEFAULTS, "airline": "'starlux'"}, order=" ORDER BY id",
    )
    copy_rows(
        connection, data_dir / "flight_history.sqlite3", "fare_checks", FARE_FIELDS,
        defaults=FARE_DEFAULTS, order=" ORDER BY id",
    )
    copy_rows(connection, data_dir / "crawl_pacing.sqlite3", "next_search", ("slot", "available_at"))
    copy_rows(connection, data_dir / "scheduled_runs.sqlite3", "runs", RUN_FIELDS, defaults=ROUTE_DEFAULTS)
    copy_rows(connection, data_dir / "slack_alerts.sqlite3", "active_alerts", ("target",))


def initialize(connection, path):
    if connection.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION:
        return
    with connection:
        # 取得寫入權後重新讀取版本，避免多個入口同時執行遷移。
        connection.execute("BEGIN IMMEDIATE")
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        if version == SCHEMA_VERSION:
            return
        if version not in range(SCHEMA_VERSION):
            raise sqlite3.DatabaseError(f"不支援 FlightScrap 資料庫版本 {version}。")
        if version == 0:
            for statement in SCHEMA:
                connection.execute(statement)
            if path.name == DATABASE_PATH.name:
                import_previous(connection, path.parent)
        if version < 2:
            # 舊紀錄沒有帳號歸屬，新增欄位後保留為空值。
            for statement in USER_SCHEMA:
                connection.execute(statement)
        if version < 4:
            for statement in SLACK_LINK_SCHEMA:
                connection.execute(statement)
        if version < 5:
            for statement in EMAIL_SCHEMA:
                connection.execute(statement)
        if version < 6:
            for statement in QUERY_LOG_SCHEMA:
                connection.execute(statement)
        if version < 7:
            # 保留每次執行當下的航空公司，變更排程後仍可正確顯示完成家數。
            connection.execute("ALTER TABLE runs ADD COLUMN airlines TEXT")
        # 結構與舊資料都寫入成功後才更新版本，失敗可整批復原重試。
        connection.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")


@contextmanager
def open_database(path=DATABASE_PATH):
    path = path.resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=10)) as connection:
        connection.execute("PRAGMA foreign_keys = ON")
        initialize(connection, path)
        yield connection
