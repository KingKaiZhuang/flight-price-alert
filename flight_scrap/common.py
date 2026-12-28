"""定義各個入口共用的行程、航段、報價格式與驗證規則。"""

import json
import re
from dataclasses import asdict, dataclass, field, replace
from datetime import date, datetime, timedelta, timezone

from .local_files import PROJECT_ROOT


TAIPEI = timezone(timedelta(hours=8), "Asia/Taipei")
DEFAULT_ORIGIN = "TPE"
DEFAULT_DESTINATION = "NRT"
# Python 與網頁共用機場清單，讓航線代碼和名稱一致。
AIRPORT_CATALOG = json.loads((PROJECT_ROOT / "web" / "lib" / "airports.json").read_text(encoding="utf-8"))
AIRPORTS = {code: airport["name"] for code, airport in AIRPORT_CATALOG.items()}
CARRIER_NAMES = json.loads((PROJECT_ROOT / "web" / "lib" / "carrier-names.json").read_text(encoding="utf-8"))
PRICE_DIGITS = r"([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)"


class SearchError(Exception):
    """航空公司未回傳可核對的票價結果。"""


class UnsupportedRoute(SearchError):
    """該家航空無法查詢指定的航線方向。"""


class NoDirectFlights(SearchError):
    """已確認所選條件沒有直飛航班。"""


class AccessBlocked(SearchError):
    def __init__(self, message, retry_after=None, *, status=None):
        super().__init__(message)
        self.retry_after = retry_after
        self.status = status


@dataclass(frozen=True)
class Itinerary:
    departure: date
    return_date: date | None = None
    adults: int = 1
    origin: str = DEFAULT_ORIGIN
    destination: str = DEFAULT_DESTINATION


@dataclass(frozen=True)
class FlightLeg:
    number: str
    departure_time: str
    arrival_time: str
    carrier: str = field(default="", kw_only=True)


@dataclass(frozen=True)
class FlightFare(FlightLeg):
    amount: int
    tax_included: bool = True
    return_leg: FlightLeg | None = None
    currency: str = "TWD"
    separate_tickets: bool = False

    # 日圓保留原幣金額，只有新台幣可直接與預算比較。
    @property
    def twd(self):
        return self.amount if self.currency == "TWD" else None


def fare_payload(fare):
    return {**asdict(fare), "twd": fare.twd}


def parse_route(origin, destination):
    if not isinstance(origin, str) or not isinstance(destination, str) or origin not in AIRPORTS or destination not in AIRPORTS:
        raise ValueError("請選擇清單上的出發機場和目的地。")
    if origin == destination:
        raise ValueError("出發機場與目的地不可相同。")
    return origin, destination


# 舊紀錄缺少航線欄位時，還原為桃園飛東京成田。
def saved_route(settings):
    return parse_route(settings.get("origin", DEFAULT_ORIGIN), settings.get("destination", DEFAULT_DESTINATION))


def parse_departure(value):
    try:
        departure = date.fromisoformat(value)
        if departure.isoformat() == value and departure >= datetime.now(TAIPEI).date():
            return departure
    except ValueError:
        pass
    raise ValueError("請輸入今天或之後的有效日期，格式為 YYYY-MM-DD。")


# 接受純數字與千分位寫法，金額限制在 SQLite 整數範圍內。
def parse_budget(value):
    if re.fullmatch(r"[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+", value):
        digits = value.replace(",", "").lstrip("0")
        if 0 < len(digits) <= 19 and int(digits) <= 2**63 - 1:
            return int(digits)
    raise ValueError("請輸入正整數的新台幣預算，例如 10000 或 10,000。")


# 保留舊版排程的回程參數位置，避免把原本的來回預算誤用在單程。
def parse_itinerary(departure, returning="", adults="1", origin=DEFAULT_ORIGIN, destination=DEFAULT_DESTINATION):
    outbound = parse_departure(departure)
    if returning:
        raise ValueError("目前僅支援單程查價，請移除回程日期並重新儲存行程。")
    if not re.fullmatch(r"[1-9]", adults):
        raise ValueError("成人數請選擇 1 至 9 人。")
    return Itinerary(outbound, None, int(adults), *parse_route(origin, destination))


def lowest_confirmed(fares):
    return min((fare for fare in fares if fare.tax_included and fare.currency == "TWD"),
               key=lambda fare: fare.amount, default=None)


# 官網只販售自家航班，補上航空名稱，讓各來源的報價共用顯示與篩選方式。
def with_carrier(fares, carrier):
    def tag(leg):
        return leg if leg is None or leg.carrier else replace(leg, carrier=carrier)
    return [replace(tag(fare), return_leg=tag(fare.return_leg)) for fare in fares]


def flight_name(leg):
    carrier = leg.carrier.strip()
    key = " ".join(carrier.lower().split())
    # 捷星同一品牌有多家營運公司，先依展示的班號辨識。
    code = leg.number[:2].lower()
    translation = CARRIER_NAMES.get(f"{key}:{code}") or CARRIER_NAMES.get(key)
    label = f"{translation}（{carrier}）" if translation and translation != carrier else carrier
    return " ".join(part for part in (label, leg.number) if part)


def flight_numbers(fare):
    if fare is None:
        return None
    if fare.return_leg:
        return f"{flight_name(fare)} / {flight_name(fare.return_leg)}"
    return flight_name(fare)
