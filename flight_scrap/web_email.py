"""讀取或更新網頁帳號的 Email 票價通知設定。"""

import json
import sys

from .gmail import GmailError, email_status, set_email_alerts


def main():
    action, raw_user_id = sys.argv[1:]
    user_id = int(raw_user_id)
    try:
        if action in ("enable", "disable"):
            set_email_alerts(user_id, action == "enable")
        elif action != "status":
            return 2
        result = email_status(user_id)
    except GmailError as error:
        result = {"error": str(error)}
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
