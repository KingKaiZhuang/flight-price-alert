# 接收命令列參數，呈現各家航空的查價進度與比價結果。

import argparse
import sys
from datetime import datetime

from .common import DEFAULT_DESTINATION, DEFAULT_ORIGIN, flight_name, flight_numbers, lowest_confirmed, parse_budget, parse_itinerary
from .query import STANDARD_AIRLINES, enabled_airlines, query_fares
from .notifications import query_with_notifications


# 有帶參數時直接使用，缺少日期或預算時在終端機提問。
def read_settings(parser, args):
    try:
        itinerary = parse_itinerary(
            args.departure or input("出發日（YYYY-MM-DD）：").strip(),
            adults=args.adults, origin=args.origin, destination=args.destination,
        )
        budget = parse_budget(args.budget or input("預算（新台幣）：").strip())
    except ValueError as error:
        parser.error(str(error))
    return itinerary, budget


# 依票價是否含稅及有無回程，標示金額的計算方式。
def print_fares(fares, budget):
    for fare in fares:
        if fare.tax_included:
            basis = "成人含稅總價"
        elif fare.return_leg:
            basis = "去回程卡片價相加"
        else:
            basis = "航班卡片價"
        print(f"  {flight_name(fare)}  {fare.departure_time} → {fare.arrival_time}  {fare.currency} {fare.amount:,} 起（{basis}）")
        if fare.return_leg:
            leg = fare.return_leg
            print(f"    回程 {flight_name(leg)}  {leg.departure_time} → {leg.arrival_time}")
        if fare.separate_tickets:
            print("    分開購票")
    lowest = lowest_confirmed(fares)
    if lowest:
        status = "符合預算" if lowest.twd <= budget else "超出預算"
        print(f"  {status}｜最低含稅票價 TWD {lowest.twd:,}")
    elif any(fare.tax_included for fare in fares):
        print("  含稅報價保留官網原幣，僅新台幣報價可與預算比較。")
    elif fares:
        print("  卡片價的計價人數及費用涵蓋範圍待確認，整筆金額以官網訂位摘要為準。")
    else:
        print("  官網沒有顯示符合條件且可用的經濟艙價格。")
    return lowest


def main(airlines=None):
    parser = argparse.ArgumentParser(description="查詢星宇航空直飛票價。")
    parser.add_argument("departure", nargs="?", metavar="YYYY-MM-DD", help="出發日期")
    parser.add_argument("budget", nargs="?", metavar="TWD", help="新台幣預算")
    parser.add_argument("--airline", choices=STANDARD_AIRLINES, help="只查指定來源（不受網頁的來源開關限制）")
    parser.add_argument("--adults", default="1", metavar="1-9", help="成人數（預設 1 位）")
    parser.add_argument("--origin", default=DEFAULT_ORIGIN, help="出發機場代碼（預設 TPE）")
    parser.add_argument("--destination", default=DEFAULT_DESTINATION, help="目的地機場代碼（預設 NRT）")
    args = parser.parse_args()
    itinerary, budget = read_settings(parser, args)
    # 有指定來源時採用該選項，其餘情況使用入口傳入的清單或網頁的來源開關。
    selected = (args.airline,) if args.airline else tuple(airlines or enabled_airlines())
    lowest_fares = []
    fatal = False

    # 逐筆處理查價事件，讓等候、報價和錯誤即時顯示。
    def report(event):
        nonlocal fatal
        kind = event["type"]
        name = event.get("name")
        if kind == "waiting":
            print(f"\n等候 {event['seconds']} 秒再查詢{name}…", flush=True)
        elif kind == "cooldown":
            print(f"\n【{name}】仍在冷卻期，略過本次查詢（至少再等 {event['seconds']} 秒）。")
        elif kind == "searching":
            print(f"\n【{name}】{event.get('message') or '查詢中…'}", flush=True)
        elif kind == "no_direct":
            print(f"【{name}】沒有直飛航班｜{event['message']}")
            if event.get("warning"):
                print(f"  {event['warning']}", file=sys.stderr)
        elif kind in ("error", "unsupported"):
            print(f"  查詢未完成｜{event['message']}")
            if "seconds" in event:
                print(f"  已暫停{name}查詢 {event['seconds']} 秒。")
        elif kind == "fatal":
            fatal = True
            print(event["message"], file=sys.stderr)
        elif kind == "email":
            print(event["message"], file=sys.stdout if event["sent"] else sys.stderr)
        elif kind == "result":
            checked_at = datetime.fromisoformat(event["checkedAt"])
            source = "快取報價，原查詢時間" if event.get("cached") else "查詢時間"
            print(f"  {source}（台北）{checked_at:%Y-%m-%d %H:%M:%S}")
            cheapest = print_fares(event["fares"], budget)
            if cheapest:
                lowest_fares.append((name, cheapest))
                previous = event["previousTwd"]
                if previous is not None:
                    print(f"  相同行程上次最低 TWD {previous:,}｜本次變動 TWD {cheapest.twd - previous:+,}")
            if event["warning"]:
                print(f"  {event['warning']}", file=sys.stderr)

    route = f"{itinerary.origin} → {itinerary.destination}"
    print(f"\n{itinerary.departure}｜{route}｜單程直飛｜{itinerary.adults} 位成人經濟艙｜預算 TWD {budget:,}")
    completed = query_with_notifications(query_fares, itinerary, budget, selected, report)
    # 各家都有可確認的新台幣含稅價時，才標出最低價。
    if len(selected) > 1:
        print(f"\n完成查詢 {completed}/{len(selected)} 家")
        if len(lowest_fares) == len(selected):
            best = min(fare.twd for _, fare in lowest_fares)
            for name, fare in sorted(lowest_fares, key=lambda entry: entry[1].twd):
                numbers = flight_numbers(fare)
                badge = "｜本次最低" if fare.twd == best else ""
                print(f"{name} {numbers}｜含稅總價 TWD {fare.twd:,} 起{badge}")
    return 0 if completed and not fatal else 1
