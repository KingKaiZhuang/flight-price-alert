"""儲存 Google 登入後取得的使用者資料，並回傳本機帳號編號。"""

import json
import sys
from datetime import datetime, timezone

from .database import DATABASE_PATH, open_database


def save_google_user(subject, name, email, image, path=DATABASE_PATH, *, email_verified=False):
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    # 以 Google 帳號識別碼比對，同一帳號更新顯示資料時保留原本的紀錄歸屬。
    with open_database(path) as connection, connection:
        connection.execute("""
            INSERT INTO users (google_subject, name, email, image_url, created_at, last_login_at, email_verified)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(google_subject) DO UPDATE SET
                name = excluded.name, email = excluded.email, image_url = excluded.image_url,
                last_login_at = excluded.last_login_at, email_verified = excluded.email_verified,
                email_alerts = CASE
                    WHEN lower(users.email) = lower(excluded.email) AND excluded.email_verified = 1
                    THEN users.email_alerts ELSE 0
                END
        """, (subject, name, email, image, now, now, int(email_verified)))
        return connection.execute("SELECT id FROM users WHERE google_subject = ?", (subject,)).fetchone()[0]


def main():
    profile = json.load(sys.stdin)
    user_id = save_google_user(
        profile["subject"], profile.get("name"), profile.get("email"), profile.get("image"),
        email_verified=profile.get("emailVerified") is True,
    )
    print(json.dumps({"id": str(user_id)}))


if __name__ == "__main__":
    main()
