# 操作星宇航空訂位頁，核對並擷取直飛經濟艙票價。

import re
from contextlib import suppress
from dataclasses import replace
from urllib.parse import urlencode

from playwright.sync_api import Error as BrowserError
from playwright.sync_api import TimeoutError as BrowserTimeout, expect

from ..booking import browser_page, check_booking_page, node_text, parse_html, pause_before_search, scroll_control_into_view
from ..common import DEFAULT_DESTINATION, DEFAULT_ORIGIN, PRICE_DIGITS, FlightFare, FlightLeg, SearchError, UnsupportedRoute, with_carrier


CARRIER = "STARLUX Airlines"
ACTION_PAUSE_MS = 3_000
RESULT_PREVIEW_MS = 5_000
RESULT_SCROLL_STEP_PX = 160
RESULT_SCROLL_PAUSE_MS = 2_000
MAX_RESULT_SCROLL_STEPS = 120
BOOKING_URL = (
    "https://www.starlux-airlines.com/zh-TW/booking/book-flight/"
    "search-a-flight"
)
FARE_PATTERN = re.compile(rf"\b(TWD|JPY)\s*{PRICE_DIGITS}(?:\.00)?(?:\s+起)?$")
# 當日經濟艙售完時，結果頁不列航班卡片，只顯示這則提示。
SOLD_OUT = re.compile(r"所選艙等已售完")


def qa(name):
    return f'[data-qa="qa-{name}"]'


def date_label(day):
    return f"{day.year}年{day.month}月{day.day}日"


def click_control(control):
    scroll_control_into_view(control)
    control.click()
    control.page.wait_for_timeout(ACTION_PAUSE_MS)


def show_result(page, locator, report):
    # 先關閉可能蓋住結果的廣告，再展示並往下捲動。
    try:
        dismiss_booking_promotion(page, report, timeout=2_500)
        with suppress(BrowserError):
            scroll_control_into_view(locator)
        report("正在慢速捲動星宇航班結果。")
        if locator.is_visible():
            scroller = locator.evaluate_handle("""card => {
                for (let element = card.parentElement; element; element = element.parentElement) {
                    const overflow = getComputedStyle(element).overflowY;
                    if (/^(auto|scroll|overlay)$/.test(overflow) && element.scrollHeight > element.clientHeight) {
                        return element;
                    }
                }
                return document.scrollingElement;
            }""")
        else:
            scroller = page.evaluate_handle("() => document.scrollingElement")
        previous = None
        stalled = 0
        for _ in range(MAX_RESULT_SCROLL_STEPS + 1):
            if dismiss_booking_promotion(page, report):
                previous = None
                stalled = 0
            position = scroller.evaluate("element => [element.scrollTop, element.clientHeight, element.scrollHeight]")
            top, visible, height = position
            if position == previous and top + visible >= height - 2:
                report("已捲動到結果頁底，停留 5 秒。")
                break
            stalled = stalled + 1 if position == previous else 0
            if stalled >= 2:
                report("頁面沒有繼續向下捲動，保留已取得的報價。")
                break
            if top + visible < height - 2:
                scroller.evaluate(
                    "(element, pixels) => element.scrollBy({top: pixels, behavior: 'smooth'})",
                    RESULT_SCROLL_STEP_PX,
                )
            previous = position
            page.wait_for_timeout(RESULT_SCROLL_PAUSE_MS)
        else:
            report("已達捲動步數上限，保留已取得的報價。")
    except BrowserError:
        report("結果頁捲動中斷，保留已取得的報價。")

    with suppress(BrowserError):
        page.wait_for_timeout(RESULT_PREVIEW_MS)


# 逐月翻閱日曆，直到找到當月可選取的出發日。
def choose_day(calendar, selected, report):
    report(f"正在等待日曆顯示 {selected}。")
    day = calendar.locator(f'.vc-day.id-{selected.isoformat()}.in-month [role="button"]:visible')
    next_month = calendar.get_by_role("button", name="Next Months")
    first_month = calendar.locator('.vc-title:visible').first
    first_month.wait_for(state="visible")
    calendar.locator('.vc-day.in-month [role="button"]:visible').first.wait_for(state="visible")

    for _ in range(13):
        if day.is_visible():
            expect(day).to_be_enabled()
            click_control(day)
            report(f"已點選 {selected}。")
            return
        if not next_month.is_enabled():
            break
        month = first_month.inner_text()
        report(f"目前顯示 {month}，正在切換至下一個月。")
        click_control(next_month)
        expect(first_month).not_to_have_text(month)

    raise SearchError(f"星宇日曆無法選擇 {selected}。請確認日期在開放訂位範圍內。")


# 選取去回程後，核對日期欄位顯示的完整日期。
def select_dates(page, field, itinerary, report):
    calendar = page.locator('[role="dialog"]:visible').filter(has=page.locator('.vc-pane'))
    if not calendar.is_visible():
        click_control(field)
    calendar.wait_for(state="visible")
    choose_day(calendar, itinerary.departure, report)
    expected = date_label(itinerary.departure)
    if itinerary.return_date:
        choose_day(calendar, itinerary.return_date, report)
        expected += " - " + date_label(itinerary.return_date)
    expect(field).to_have_value(expected)
    report(f"已核對日期欄：{expected}。")


def search_fares(itinerary, *, on_progress=None):
    return with_carrier(find_fares(itinerary, on_progress=on_progress), CARRIER)


def find_fares(itinerary, *, on_progress=None):
    def report(message):
        if on_progress is not None:
            on_progress(message)

    report("正在開啟星宇官網訂位頁。")
    with browser_page(headless=False, maximize=True, action_delay_ms=0) as page:
        # 先用機場代碼預填官網，再確認出發地與目的地確實帶入。
        route = urlencode({"from": itinerary.origin, "to": itinerary.destination})
        response = page.goto(f"{BOOKING_URL}?{route}", wait_until="domcontentloaded", timeout=30_000)
        if response is None:
            raise SearchError("無法開啟星宇訂位表單。")
        check_booking_page(page, response.status, response.headers.get("retry-after"))

        form = page.locator("main")
        trip = form.locator('select:has(option[value="one-way"]):visible')
        trip.wait_for()
        cookie = page.get_by_text("拒絕", exact=True).filter(visible=True).first
        try:
            cookie.wait_for(state="visible", timeout=2_500)
        except BrowserTimeout:
            pass
        else:
            report("正在關閉星宇官網 Cookie 提示。")
            click_control(cookie)
            cookie.wait_for(state="hidden")

        trip_type = "round-trip" if itinerary.return_date else "one-way"
        report("正在選擇來回行程。" if itinerary.return_date else "正在選擇單程行程。")
        scroll_control_into_view(trip)
        trip.select_option(trip_type)
        page.wait_for_timeout(ACTION_PAUSE_MS)
        expect(trip).to_have_value(trip_type)
        try:
            expect(form.locator(f"{qa('btn-from')}:visible")).to_contain_text(re.compile(rf"\b{itinerary.origin}\b"))
            expect(form.locator(f"{qa('btn-to')}:visible")).to_contain_text(re.compile(rf"\b{itinerary.destination}\b"))
        except AssertionError as error:
            check_booking_page(page, 200)
            raise UnsupportedRoute(f"星宇訂位頁未能帶入 {itinerary.origin} → {itinerary.destination}。") from error

        report(f"已核對航線 {itinerary.origin} → {itinerary.destination}。")
        report(f"正在選擇 {itinerary.adults} 位成人與經濟艙。")
        click_control(form.locator(f"{qa('btn-paxAndCabin')}:visible"))
        passengers = page.locator(f"{qa('modal-paxAndCabin')}:visible")
        passengers.wait_for(state="visible")
        adult_plus = passengers.locator(f"{qa('item-adult')} {qa('btn-plus')}")
        for _ in range(itinerary.adults - 1):
            if not adult_plus.is_enabled():
                raise SearchError("星宇官網目前無法選擇這個成人數。")
            click_control(adult_plus)
        for category, count in (("adult", str(itinerary.adults)), ("kid", "0"), ("infant", "0")):
            expect(passengers.locator(f"{qa(f'item-{category}')} {qa('lbl-count')}")).to_have_text(count)
        cabin = passengers.locator(qa("ddl-cabinClasses"))
        scroll_control_into_view(cabin)
        cabin.select_option("eco")
        page.wait_for_timeout(ACTION_PAUSE_MS)
        expect(cabin).to_have_value("eco")
        click_control(passengers.locator(qa("btn-confirm")))
        expect(form.locator(f"{qa('ddl-paxAndCabin')}:visible")).to_have_value(
            f"{itinerary.adults} 旅客, 經濟艙"
        )

        report("已核對旅客人數與艙等，正在選擇日期。")
        select_dates(page, form.locator(f"{qa('datetime-date')}:visible"), itinerary, report)
        # 先將搜尋按鈕捲入視窗，再等待送出。
        search_button = form.locator(f"{qa('btn-search')}:visible")
        scroll_control_into_view(search_button)
        expect(search_button).to_be_enabled()
        report("表單核對完成，等候 8 秒後送出查詢。")
        pause_before_search()
        search_button.click()
        report("已送出查詢，正在等候航班結果。")

        flights = page.locator(f"{qa('item-flight')}:visible")
        sold_out = page.get_by_text(SOLD_OUT).filter(visible=True)
        try:
            page.wait_for_url("**/zh-TW/booking/search-result*", timeout=30_000)
            flights.first.or_(sold_out.first).wait_for(timeout=25_000)
        except BrowserTimeout as error:
            check_booking_page(page, 200)
            raise SearchError("星宇官網未回傳可辨識的航班結果，無法判定當日票價。") from error
        # 官網明確顯示售完時沒有可售報價，仍算完成本次查詢。
        if not flights.count() and sold_out.count():
            report("官網顯示所選日期的經濟艙已售完。")
            show_result(page, sold_out.first, report)
            return []

        report("航班已載入，正在核對航線、日期與含稅票價。")
        outbound = parse_fares(
            parse_html(page.content()), itinerary.departure,
            direction="去程" if itinerary.return_date else "單程",
            origin=itinerary.origin, destination=itinerary.destination,
        )
        if not itinerary.return_date or not outbound:
            show_result(page, flights.first, report)
            return outbound
        return read_roundtrip(page, outbound[0], itinerary, report)


# 選定去程的經濟艙方案後，官網才會顯示可搭配的回程。
def read_roundtrip(page, outbound, itinerary, report):
    flight = page.locator(f"{qa('item-flight')}:visible").filter(
        has=page.locator(qa("lbl-flightNo")).filter(has_text=re.compile(rf"^\s*{outbound.number}\s*$"))
    )
    economy = flight.locator(f"{qa('btn-cabin')}:visible").filter(
        has=page.locator(qa("lbl-cabin")).filter(has_text=re.compile(r"^\s*經濟艙\s*$"))
    )
    report(f"正在查看去程 {outbound.number} 的經濟艙方案。")
    dismiss_booking_promotion(page, report)
    click_control(economy)
    try:
        price, button = lowest_available_product(page, outbound.currency)
        report("已找到可選的去程方案，等候 8 秒後選取。")
        pause_before_search()
        dismiss_booking_promotion(page, report)
        click_control(button)
        report("已選取去程方案，正在等候回程結果。")
        return_heading = page.locator(f"{qa('title-flight')}:visible").filter(has_text="回程")
        return_heading.wait_for(timeout=25_000)
    except BrowserTimeout as error:
        check_booking_page(page, 200)
        raise SearchError("星宇官網未顯示可核對的來回票價組合。") from error
    fares = combine_roundtrip(
        parse_html(page.content()), replace(outbound, amount=price), itinerary.return_date,
        origin=itinerary.destination, destination=itinerary.origin,
    )
    with suppress(BrowserError):
        return_section = page.locator(qa("item-result")).filter(has=return_heading)
        return_card = return_section.locator(f"{qa('item-flight')}:visible").first
        show_result(page, return_card if return_card.count() else return_heading, report)
    return fares


# 只關閉有「立即預訂」的促銷廣告，避免點到其他視窗的關閉按鈕。
def dismiss_booking_promotion(page, report, *, timeout=0):
    promotion = page.locator(".aiq-B8_3Bu, [data-aiq-notification-id].qg-inweb-multiple-actions").filter(
        has=page.get_by_role("button", name="立即預訂", exact=True),
        visible=True,
    )
    close = promotion.get_by_role("button", name="Close", exact=True).filter(visible=True).first
    if timeout:
        try:
            close.wait_for(state="visible", timeout=timeout)
        except BrowserTimeout:
            return False
    elif not close.is_visible():
        return False

    report("星宇結果頁出現促銷廣告，正在關閉。")
    click_control(close)
    close.wait_for(state="hidden", timeout=5_000)
    report("星宇促銷廣告已關閉。")
    return True


def lowest_available_product(page, currency="TWD"):
    products = page.locator(f"{qa('item-price')}:visible")
    products.first.wait_for()
    choices = []
    for product in products.all():
        button = product.locator(qa("btn-price")).filter(has_text="選擇")
        if not button.count() or not button.is_enabled():
            continue
        # 艙等卡片顯示起價，實際選擇方案時以方案金額為準。
        field = product.locator(qa("lbl-totalPrices"))
        if not field.count():
            continue
        price = FARE_PATTERN.search(" ".join(field.locator("..").inner_text().split()))
        if price and price[1] == currency:
            choices.append((int(price[2].replace(",", "")), button))
    if not choices:
        raise SearchError(f"星宇官網未顯示含 {currency} 價格的可選經濟艙方案。")
    return min(choices, key=lambda choice: choice[0])


def field_text(node, name):
    field = node.select_one(qa(name))
    return node_text(field) if field is not None else ""


# 核對去程方案金額，再加上反向航線回程的加價。
def combine_roundtrip(result, outbound, return_date, *, origin=DEFAULT_DESTINATION, destination=DEFAULT_ORIGIN):
    total = FARE_PATTERN.search(field_text(result, "lbl-totalPrice"))
    if not total or total[1] != outbound.currency or int(total[2].replace(",", "")) != outbound.amount:
        raise SearchError("無法核對星宇官網顯示的來回組合基準價。")
    incoming = parse_fares(result, return_date, direction="回程", origin=origin, destination=destination)
    if not incoming:
        return []
    returning = incoming[0]
    if returning.currency != outbound.currency:
        raise SearchError("星宇去回程報價使用不同幣別，無法核對整筆總價。")
    return [FlightFare(
        outbound.number, outbound.departure_time, outbound.arrival_time,
        outbound.amount + returning.amount,
        return_leg=FlightLeg(returning.number, returning.departure_time, returning.arrival_time),
        currency=outbound.currency,
    )]


# 先選出單程、去程或回程區塊，再逐班核對機場、日期與直飛資訊。
def parse_fares(result, departure, *, direction="單程", origin=None, destination=None):
    section = next(
        (block for block in result.select(qa("item-result"))
         if field_text(block, "title-flight").startswith(direction)),
        None,
    )
    if section is None:
        raise SearchError(f"官網結果頁未顯示{direction}航班。")

    if origin is None and destination is None:
        origin, destination = (DEFAULT_DESTINATION, DEFAULT_ORIGIN) if direction == "回程" else (DEFAULT_ORIGIN, DEFAULT_DESTINATION)
    matches_route = False
    departure_label = date_label(departure)
    fares = []
    for flight in section.select(f"{qa('list-flights')} {qa('item-flight')}"):
        if field_text(flight, "lbl-originCode") != origin or field_text(flight, "lbl-destinationCode") != destination:
            continue
        if departure_label not in field_text(flight, "lbl-departureDate").replace(" ", ""):
            continue
        matches_route = True
        stops = flight.select_one(qa("block-stops"))
        if stops is None:
            raise SearchError("無法確認搜尋結果的停靠資訊。")
        if node_text(stops) or stops.select_one('button, [role="button"]') is not None:
            continue

        number = field_text(flight, "lbl-flightNo")
        if not re.fullmatch(r"JX\s*\d{1,4}", number):
            continue
        for cabin in flight.select(qa("btn-cabin")):
            if field_text(cabin, "lbl-cabin") != "經濟艙":
                continue
            if cabin.has_attr("disabled") or cabin.get("aria-disabled") == "true":
                continue
            price = field_text(cabin, "lbl-price")
            fare = FARE_PATTERN.search(price)
            if direction == "回程" and (fare is None or not price[:fare.start()].rstrip().endswith("+")):
                raise SearchError(f"{number} 的回程加價無法確認。")
            if fare is None:
                raise SearchError(f"{number} 的經濟艙價格無法辨識為新台幣或日圓。")
            departure_time = field_text(flight, "lbl-departureTime")
            arrival_time = field_text(flight, "lbl-arrivalTime")
            if not all(re.fullmatch(r"\d{2}:\d{2}", time) for time in (departure_time, arrival_time)):
                raise SearchError(f"{number} 的起降時間格式不完整。")
            fares.append(FlightFare(number, departure_time, arrival_time, int(fare[2].replace(",", "")), currency=fare[1]))

    if not matches_route:
        raise SearchError("無法確認官網回傳的航線與出發日符合查詢條件。")
    if len({fare.currency for fare in fares}) > 1:
        raise SearchError("星宇官網回傳多種幣別，無法核對同一趟航班的票價。")
    return sorted(fares, key=lambda fare: (fare.amount, fare.departure_time))
