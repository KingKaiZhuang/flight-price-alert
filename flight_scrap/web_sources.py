"""讀取或更新查詢來源開關，供網頁設定使用。"""

import json
import sys

from .query import AIRLINES, available_airlines, enabled_airlines
from .sources import SourceError, disabled_sources, save_enabled


def source_status(user_id):
    enabled = set(enabled_airlines(user_id))
    return {
        "sources": [
            {"key": key, "name": AIRLINES[key][0], "enabled": key in enabled}
            for key in available_airlines(user_id)
        ],
    }


def update_sources(requested, user_id):
    available = set(available_airlines(user_id))
    if not requested:
        raise SourceError("請至少開啟一個查詢來源。")
    if set(requested) - available:
        raise SourceError("查詢來源不明或目前帳號無法使用。")
    known = tuple(AIRLINES)
    # 更新目前帳號可選的來源時，保留看不到的虎航設定。
    disabled = disabled_sources(known)
    hidden_enabled = [key for key in known if key not in available and key not in disabled]
    save_enabled(known, [*requested, *hidden_enabled])


def main():
    action, *args = sys.argv[1:] or ["status"]
    try:
        if action == "set":
            enabled, user_id = (args + ["", ""])[:2]
            update_sources([key for key in enabled.split(",") if key], user_id)
        elif action == "status":
            user_id = args[0] if args else None
        else:
            return 2
        result = source_status(user_id)
    except SourceError as error:
        result = {"error": str(error)}
    except OSError:
        result = {"error": "無法儲存查詢來源設定。"}
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
