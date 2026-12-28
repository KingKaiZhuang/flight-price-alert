# 把主資料庫的查價歷史輸出為 JSON，供 Next.js 走勢頁讀取。

import json
import sys

from .history import load_history


if __name__ == "__main__":
    user_id = int(sys.argv[1])
    print(json.dumps({"checks": load_history(user_id=user_id)}, ensure_ascii=False, separators=(",", ":")))
