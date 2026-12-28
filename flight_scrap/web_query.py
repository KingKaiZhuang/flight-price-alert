# 接收 Next.js 傳入的行程，逐行回傳查價事件。

import json
import sys
from functools import partial

from .common import fare_payload, parse_budget, parse_itinerary
from .query import enabled_airlines, query_fares
from .notifications import query_with_notifications


# 將報價資料轉成 JSON，立即寫出每行供網頁更新進度。
def emit(event):
    if "fares" in event:
        event = {**event, "fares": [fare_payload(fare) for fare in event["fares"]]}
    print(json.dumps(event, ensure_ascii=False, separators=(",", ":")), flush=True)


# 網頁會在完整行程後傳入伺服器驗證過的帳號編號。
def main():
    args = sys.argv[1:]
    if len(args) not in (2, 4, 6, 7):
        emit({"type": "fatal", "message": "查詢參數格式有誤。"})
        return 2
    try:
        user_id = int(args.pop()) if len(args) == 7 else None
        itinerary = parse_itinerary(args[0], *args[2:])
        budget = parse_budget(args[1])
    except ValueError as error:
        emit({"type": "fatal", "message": str(error)})
        return 2
    # 先告訴網頁本輪依開關查詢哪些來源，結果卡片與完成家數以此為準。
    airlines = enabled_airlines(user_id)
    emit({"type": "sources", "airlines": list(airlines)})
    completed = query_with_notifications(
        partial(query_fares, user_id=user_id), itinerary, budget, airlines, emit, user_id=user_id,
    )
    # 查價流程結束後，回報已完成的航空家數。
    emit({"type": "done", "completed": completed})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
