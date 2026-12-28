"""台灣虎航本機查詢工具，使用專用 Chrome 開啟官網與讀取單程航班。"""

import argparse
import os
import re
import sys
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import Error as BrowserError, TimeoutError as BrowserTimeout, expect, sync_playwright

from ..local_files import env_value
from ..booking import check_booking_page, node_text, parse_html, scroll_control_into_view
from ..common import (
    DEFAULT_DESTINATION, DEFAULT_ORIGIN, PRICE_DIGITS, AccessBlocked, FlightFare, SearchError, parse_itinerary,
)


BOOKING_URL = "https://booking.tigerairtw.com/zh-TW/index"

BOOKING_HOST = "booking.tigerairtw.com"
PACING_KEY = "tigerair"
RESULT_PATH = "/zh-TW/flight-result"
CARD_SELECTOR = '[data-e2e-test-id^="journey-0-itinerary-"].q-card'
PRICE_SELECTOR = ".itinerary-btn .price-group .price-indicator-group"
CARD_PRICE = re.compile(rf"([A-Z]{{3}})\s+{PRICE_DIGITS}(?:\.(\d{{1,2}}))?")
CARD_AMOUNT = re.compile(rf"{PRICE_DIGITS}(?:\.\d{{1,2}})?")
# 走勢頁與通知目前支援的幣別。
CARD_CURRENCIES = ("TWD", "JPY")
FLIGHT_NUMBER = re.compile(r"\bIT\s*(\d{2,4})\b")
CLOCK_TIME = r"(?:[01]\d|2[0-3]):[0-5]\d"
ACTION_PAUSE_MS = 5_000
CALENDAR_READY_MS = 15_000
COVER_CLOSE_MS = 1_500
TYPE_DELAY_MS = 750
DATE_TYPE_DELAY_MS = 1_000
MEMBER_READY_MS = 8_000
MEMBER_LOGIN_TIMEOUT_MS = 180_000
BEFORE_SEARCH_MS = 5_000
AFTER_SEARCH_MS = 7_000
SCROLL_STEP_PX = 160
SCROLL_PAUSE_MS = 2_500
MAX_SCROLL_STEPS = 120
BLOCK_NOTICE = re.compile(r"^\s*(?:請確認您是人類|驗證您是人類|拒絕存取|Access Denied|Too Many Requests)[。.!]?\s*$", re.I)
NO_FLIGHTS = re.compile(r"^(?:沒有可用的航班|目前沒有可用的航班|查無航班|找不到符合條件的航班)[。！]?$")


@dataclass(frozen=True)
class FlightCard:
    number: str
    departure: str
    arrival: str
    currency: str | None
    amount: str | None
    sold_out: bool


def card_fares(cards):
    """把可售且有價格的卡片轉成共用報價格式，標示為未含稅核對的卡片價。"""
    fares = []
    for card in cards:
        if card.sold_out or card.currency not in CARD_CURRENCIES or not CARD_AMOUNT.fullmatch(card.amount or ""):
            continue
        price = float(card.amount.replace(",", ""))
        if price > 0:
            fares.append(FlightFare(
                card.number, card.departure, card.arrival, int(price) if price.is_integer() else price,
                tax_included=False, currency=card.currency,
            ))
    return fares


def can_use_member_profile(user_id):
    owner_id = env_value("FLIGHTSCRAP_TIGERAIR_OWNER_ID").strip()
    return owner_id.isdecimal() and user_id is not None and str(user_id) == owner_id


def profile_directory():
    # 專用設定檔存放在目前使用者的本機資料夾，跨 Git 工作目錄共用。
    base = Path(os.environ["LOCALAPPDATA"]) if os.name == "nt" else Path.home() / ".local" / "share"
    return base / "FlightScrap" / "Tigerair" / "Chrome"


@contextmanager
def member_page():
    """沿用同一個 Chrome 設定檔，讓瀏覽器管理官網核發的登入狀態。"""
    directory = profile_directory()
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        try:
            context = playwright.chromium.launch_persistent_context(
                user_data_dir=directory, channel="chrome", headless=False,
                locale="zh-TW", timezone_id="Asia/Taipei", no_viewport=True,
                args=["--start-maximized"],
            )
        except BrowserError as error:
            raise SearchError("無法開啟虎航專用 Chrome。請確認 Chrome 已安裝，並關閉其他虎航專用視窗。") from error
        try:
            page = context.pages[0] if context.pages else context.new_page()
            page.set_default_timeout(12_000)
            response = page.goto(BOOKING_URL, wait_until="domcontentloaded", timeout=45_000)
            if response is not None:
                check_booking_page(
                    page, response.status, response.headers.get("retry-after"), page_name="台灣虎航訂位頁",
                )
            yield page
        finally:
            if context.browser and context.browser.is_connected():
                context.close()


def member_login_button(page):
    return page.get_by_role("toolbar").get_by_role("button").filter(
        has_text=re.compile(r"^\s*person\s*$"), visible=True,
    ).first


def open_member_window():
    print("正在開啟虎航專用 Chrome。請直接在官網完成登入與驗證。", flush=True)
    try:
        with member_page() as page:
            # 已登入時保留官網目前狀態，由使用者決定何時關閉所有分頁。
            person = member_login_button(page)
            try:
                person.wait_for(state="visible", timeout=12_000)
            except BrowserError:
                if page.is_closed():
                    return 0
                print("請在右上角確認會員狀態，登入逾期時可由官網重新登入。", flush=True)
            else:
                if person.is_visible():
                    person.click(timeout=10_000)
            print("請保留此視窗進行測試，完成後關閉所有虎航專用視窗。", flush=True)
            page.context.wait_for_event("close", timeout=0)
    except (AccessBlocked, SearchError) as error:
        print(str(error), file=sys.stderr)
        return 1
    except BrowserError:
        print("虎航瀏覽器無法使用。請確認 Chrome 已安裝，且這個設定檔沒有其他程式正在使用。", file=sys.stderr)
        return 1
    return 0



def click_and_pause(page, control):
    scroll_control_into_view(control)
    control.click()
    page.wait_for_timeout(ACTION_PAUSE_MS)


def check_access(page, denied):
    if denied:
        status, retry_after = denied[0]
        check_booking_page(page, status, retry_after, page_name="台灣虎航訂位頁")
    if (
        urlsplit(page.url).path.rstrip("/").endswith("/warning")
        or page.get_by_text(BLOCK_NOTICE).filter(visible=True).first.is_visible()
        or page.locator('iframe[title*="challenge" i]').filter(visible=True).first.is_visible()
    ):
        raise AccessBlocked("台灣虎航顯示限制或驗證畫面，已停止查詢。")


def select_one_way(page):
    radio = page.get_by_role("radio", name="單程", exact=True).filter(visible=True).first
    if radio.is_visible():
        if not radio.is_checked():
            click_and_pause(page, radio)
        expect(radio).to_be_checked()
        return
    dropdown = page.locator('label.q-select input[role="combobox"]').filter(visible=True).first
    if dropdown.input_value() != "單程":
        click_and_pause(page, dropdown.locator("xpath=ancestor::label[1]"))
        option = page.get_by_role("option", name=re.compile(r"單程\s*$")).or_(
            page.get_by_text("單程", exact=True)
        ).filter(visible=True).first
        click_and_pause(page, option)
    expect(dropdown).to_have_value("單程")


def select_airport(page, field_name, airport):
    field = page.locator(f'[data-e2e-test-id="{field_name}"] input').filter(visible=True)
    if re.match(rf"^{airport}\b\s*\S", field.input_value()):
        return
    click_and_pause(page, field)
    field.fill("")
    field.press_sequentially(airport, delay=TYPE_DELAY_MS)
    page.wait_for_timeout(ACTION_PAUSE_MS)
    option = page.locator('button[data-e2e-test-id^="station-"]').filter(
        has_text=re.compile(rf"^\s*{airport}\b"),
        visible=True,
    ).first
    try:
        click_and_pause(page, option)
    except BrowserTimeout as error:
        raise SearchError(f"虎航表單找不到可選的機場 {airport}。") from error
    expect(field).to_have_value(re.compile(rf"^{airport}\b\s*\S"))


def find_search_button(page):
    return page.locator('button[type="submit"][data-e2e-test-id="search"]').filter(
        has_text=re.compile(r"^\s*搜尋\s*$"), visible=True,
    ).first


def search_cover(page):
    """檢查搜尋按鈕是否被浮層蓋住，回傳浮層名稱與可點擊的空白位置。"""
    return find_search_button(page).evaluate("""button => {
        let bounds = button.getBoundingClientRect();
        if (bounds.top < 0 || bounds.bottom > window.innerHeight) {
            button.scrollIntoView({behavior: "instant", block: "center"});
            bounds = button.getBoundingClientRect();
        }
        const top = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
        if (!top || button.contains(top) || top.contains(button)) return null;

        // 往外找到整個浮層，挑空白處時避開它的所有內容。
        let cover = top;
        while (cover.parentElement && !cover.parentElement.contains(button)) cover = cover.parentElement;
        const controls = "a, button, input, label, select, textarea, iframe, .q-field, "
            + "[role=button], [role=radio], [role=combobox], [role=option], [role=link]";
        let blank = null;
        for (let y = 100; y < window.innerHeight - 20 && !blank; y += 20) {
            for (let x = 20; x < window.innerWidth - 20; x += 20) {
                const element = document.elementFromPoint(x, y);
                if (!element || element.closest(controls)) continue;
                if (cover.contains(element) && !element.closest('[class*="backdrop"]')) continue;
                if (getComputedStyle(element).cursor === "pointer") continue;
                blank = [x, y];
                break;
            }
        }
        const name = `${top.tagName.toLowerCase()} ${top.getAttribute("class") || ""}`.trim().slice(0, 80);
        return {name, blank};
    }""")


def uncover_search(page, report):
    """收起蓋住搜尋按鈕的日曆，回傳按鈕目前是否可以點擊。"""
    cover = search_cover(page)
    if cover is None:
        return True
    report(f"搜尋按鈕被日曆或浮層蓋住（{cover['name']}），正在點擊空白處。")
    title = page.get_by_text("搜尋航班", exact=True).filter(visible=True).first
    for attempt in range(3):
        try:
            # 依序嘗試空白處、表單標題與 Esc。
            if attempt == 0 and cover["blank"]:
                page.mouse.click(*cover["blank"])
            elif attempt < 2:
                title.click(timeout=3_000)
            else:
                page.keyboard.press("Escape")
        except BrowserTimeout:
            pass
        page.wait_for_timeout(COVER_CLOSE_MS)
        cover = search_cover(page)
        if cover is None:
            return True
    return False


def submit_search(page, report):
    # 緊接在點擊前檢查，避免等候期間日曆又展開。
    button = find_search_button(page)
    if uncover_search(page, report):
        try:
            button.click(timeout=5_000)
            return
        except BrowserTimeout:
            pass
    # 滑鼠點不到時，把焦點移到搜尋按鈕並用 Enter 送出，不受浮層遮擋影響。
    report("滑鼠無法點擊搜尋按鈕，改用鍵盤 Enter 送出。")
    button.press("Enter")


def select_departure(page, departure, report):
    value = departure.strftime("%Y/%m/%d")
    selected_date = re.compile(rf"^\s*{departure.year}\s*/\s*0?{departure.month}\s*/\s*0?{departure.day}\s*$")
    field = page.locator('input[data-e2e-test-id="search-form-departure-date"]').or_(
        page.get_by_role("textbox", name="去程出發日期", exact=True)
    ).filter(visible=True).first
    headings = page.locator(".calendar__view .year-month").filter(visible=True)
    if selected_date.fullmatch(field.input_value()) and not headings.first.is_visible():
        return

    # 只有官網允許輸入時才用鍵盤操作。唯讀版面透過官方日曆選日。
    if field.is_editable():
        click_and_pause(page, field)
        if field.is_editable():
            report(f"正在逐字輸入去程日期 {value}。")
            field.press("ControlOrMeta+A")
            field.press_sequentially(value, delay=DATE_TYPE_DELAY_MS)
            field.press("Tab")
            try:
                expect(field).to_have_value(selected_date, timeout=5_000)
            except AssertionError:
                report("虎航未接受鍵盤輸入的日期，改用官網日曆。")
            else:
                uncover_search(page, report)
                if not headings.first.is_visible() and selected_date.fullmatch(field.input_value()):
                    return
    else:
        report("虎航日期欄目前是唯讀，改用官網日曆。")

    # 直接等雙月日曆的標題出現，避免先選到另一個仍在 DOM 裡的日曆容器。
    try:
        headings.first.wait_for(state="visible", timeout=2_000)
    except BrowserTimeout:
        control = field.locator(
            "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' q-field__control ')][1]"
        )
        click_and_pause(page, control)
        try:
            headings.first.wait_for(state="visible", timeout=CALENDAR_READY_MS)
        except BrowserTimeout:
            if field.evaluate("input => document.activeElement === input"):
                field.press("Tab")
                page.wait_for_timeout(ACTION_PAUSE_MS)
            if not headings.first.is_visible():
                click_and_pause(page, field)
            try:
                headings.first.wait_for(state="visible", timeout=CALENDAR_READY_MS)
            except BrowserTimeout as error:
                raise SearchError("點擊去程日期欄後，仍未找到虎航日曆上的月份標題。") from error

    # 月份標題可能先出現，等日期表格的數字格載入再選月份。
    dates = page.locator(
        '.calendar__view button.day-btn [data-e2e-test-id^="calendar-"][data-e2e-test-id*="-day-"]'
        ':not([data-e2e-test-id$="-undefined"])'
    ).filter(visible=True)
    try:
        dates.first.wait_for(state="visible", timeout=CALENDAR_READY_MS)
    except BrowserTimeout as error:
        raise SearchError("虎航日曆已開啟，但未顯示日期表格。") from error

    month_label = re.compile(rf"^\s*{departure.year}\s*[/／]\s*0?{departure.month}\s*$")
    marker = f'[data-e2e-test-id^="calendar-"][data-e2e-test-id$="-day-{departure.day}"]'
    for _ in range(13):
        target_heading = headings.filter(has_text=month_label).first
        if target_heading.is_visible():
            month = target_heading.locator(
                "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' calendar__view ')][1]"
            )
            day = month.locator(marker).filter(visible=True).first
            try:
                day.wait_for(state="visible", timeout=CALENDAR_READY_MS)
            except BrowserTimeout as error:
                raise SearchError(f"虎航日曆未顯示 {value} 的日期格。") from error
            # 識別碼在日期文字上，真正接收點擊的是包住日期格的按鈕。
            date_button = day.locator("xpath=ancestor::button[1]")
            try:
                expect(date_button).to_be_enabled(timeout=CALENDAR_READY_MS)
            except AssertionError as error:
                raise SearchError(f"虎航日曆中的 {value} 目前無法選取。") from error
            report(f"已找到 {departure:%Y/%m} 日曆，正在點選 {departure.day} 日。")
            date_button.click()
            try:
                expect(field).to_have_value(selected_date, timeout=5_000)
            except AssertionError as error:
                raise SearchError(f"虎航日曆已點選 {value}，但出發日期欄位沒有更新。") from error
            uncover_search(page, report)
            try:
                expect(field).to_have_value(selected_date, timeout=5_000)
            except AssertionError as error:
                raise SearchError(f"收起虎航日曆後，出發日期不再是 {value}。") from error
            return

        current = headings.first.inner_text().strip()
        first_month = re.fullmatch(r"(\d{4})\s*[/／]\s*(\d{1,2})", current)
        if not first_month:
            raise SearchError(f"無法辨識虎航日曆顯示的月份「{current}」。")
        backwards = (departure.year, departure.month) < tuple(map(int, first_month.groups()))
        selector = "button.prev-button" if backwards else 'button[data-e2e-test-id="next-month"]'
        panel = headings.first.locator(
            "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' calendar__body ')][1]"
        )
        controls = panel.locator(selector).filter(visible=True)
        control = controls.first if backwards else controls.last
        if not control.is_visible() or not control.is_enabled():
            break
        control.click()
        page.wait_for_timeout(ACTION_PAUSE_MS)
        try:
            expect(headings.first).not_to_have_text(current, timeout=5_000)
        except AssertionError as error:
            raise SearchError(f"虎航日曆停在 {current}，未能切換到 {departure:%Y/%m}。") from error

    raise SearchError(f"虎航日曆未顯示 {departure:%Y/%m}。")


def parse_flight_card(html, itinerary):
    card = parse_html(html)
    # 只從航段區取時間與班號，避免把抵達隔天的標示或金額混入航段。
    journey = card.select_one(".journey")
    if journey is None:
        return None
    text = node_text(journey)
    times = re.search(
        rf"\b({CLOCK_TIME})\s+{itinerary.origin}\b.*?\b({CLOCK_TIME})(?:\s*\+\d+)?\s+{itinerary.destination}\b",
        text,
    )
    numbers = FLIGHT_NUMBER.findall(text)
    if times is None or len(numbers) != 1:
        return None
    sold_out = "無可售機位" in node_text(card) or "售罄" in node_text(card)
    price = card.select_one(PRICE_SELECTOR)
    quote = CARD_PRICE.fullmatch(node_text(price)) if price is not None else None
    if quote:
        currency, amount, decimals = quote.groups()
        if decimals:
            amount = f"{amount}.{decimals}"
    else:
        currency = amount = None
    return FlightCard(f"IT{numbers[0]}", times[1], times[2], currency, amount, sold_out)


def read_cards(page, itinerary, denied, report):
    cards = page.locator(CARD_SELECTOR)
    no_flights = page.get_by_text(NO_FLIGHTS).filter(visible=True)
    cards.filter(visible=True).first.or_(no_flights.first).first.wait_for(state="visible", timeout=30_000)
    check_access(page, denied)
    if no_flights.first.is_visible() and not cards.filter(visible=True).first.is_visible():
        return [], True

    found = {}
    idle_at_bottom = 0
    previous = None
    for _ in range(MAX_SCROLL_STEPS):
        check_access(page, denied)
        # 每次只讀畫面上的航班卡片，換頁或重複捲到同一卡片時用卡片編號合併。
        visible_cards = cards.evaluate_all("""items => items.filter(card => {
            const rect = card.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
        }).map(card => [card.getAttribute("data-e2e-test-id"), card.outerHTML])""")
        previous_count = len(found)
        for key, html in visible_cards:
            flight = parse_flight_card(html, itinerary)
            if flight is not None and (key not in found or flight.amount is not None or flight.sold_out):
                found[key] = flight
        if len(found) > previous_count:
            report(f"已讀取 {len(found)} 筆虎航航班卡片。")

        top, height, viewport = page.evaluate("""() => {
            const root = document.scrollingElement;
            return [root.scrollTop, root.scrollHeight, root.clientHeight];
        }""")
        state = (top, height, len(found))
        at_bottom = top + viewport >= height - 3
        idle_at_bottom = idle_at_bottom + 1 if at_bottom and state == previous else 0
        if idle_at_bottom >= 2:
            if not found:
                raise SearchError("虎航結果頁的卡片中沒有可核對的直飛航班。")
            return sorted(found.values(), key=lambda flight: (flight.departure, flight.number)), True
        previous = state
        if not at_bottom:
            page.evaluate("(pixels) => window.scrollBy({top: pixels, behavior: 'smooth'})", SCROLL_STEP_PX)
        page.wait_for_timeout(SCROLL_PAUSE_MS)
    if not found:
        raise SearchError("虎航結果頁的卡片中沒有可核對的直飛航班。")
    return sorted(found.values(), key=lambda flight: (flight.departure, flight.number)), False


def search_one_way(itinerary, *, on_progress=None):
    def report(message):
        if on_progress is None:
            print(message, flush=True)
        else:
            on_progress(message)

    report("正在開啟虎航專用 Chrome。")
    with member_page() as page:
        denied = []

        def observe_denial(response):
            if (
                response.status in (403, 429)
                and response.request.is_navigation_request()
                and response.frame == page.main_frame
                and urlsplit(response.url).hostname == BOOKING_HOST
            ):
                denied.append((response.status, response.headers.get("retry-after")))

        page.on("response", observe_denial)
        stage = "檢查虎航會員與 Cookie 提示"
        try:
            check_access(page, denied)
            accept = page.get_by_role("button", name="接受", exact=True).filter(visible=True).first
            try:
                accept.wait_for(state="visible", timeout=3_000)
            except BrowserTimeout:
                pass
            else:
                report("正在處理台灣虎航 Cookie 提示。")
                click_and_pause(page, accept)
            origin = page.locator('[data-e2e-test-id="origin"]').filter(visible=True)
            origin.wait_for(state="visible")
            report("正在等候虎航官網載入會員狀態。")
            page.wait_for_timeout(MEMBER_READY_MS)
            check_access(page, denied)
            member_login = member_login_button(page)
            if member_login.is_visible():
                stage = "等候手動登入"
                report("請在開啟的虎航會員頁親自登入。回到原訂位分頁後，若仍顯示人像，請重新整理該分頁。")
                click_and_pause(page, member_login)
                try:
                    member_login.wait_for(state="hidden", timeout=MEMBER_LOGIN_TIMEOUT_MS)
                except BrowserTimeout as error:
                    check_access(page, denied)
                    raise SearchError("等待 3 分鐘後，虎航訂位頁仍顯示未登入。") from error

                origin.wait_for(state="visible")
                page.get_by_role("toolbar").wait_for(state="visible")
                page.wait_for_timeout(MEMBER_READY_MS)
                check_access(page, denied)
                if member_login.is_visible():
                    raise SearchError("虎航訂位頁仍顯示未登入，請確認右上角的會員狀態。")

            stage = "填寫單程航線與日期"
            select_one_way(page)
            report(f"正在填寫出發機場 {itinerary.origin}。")
            select_airport(page, "origin", itinerary.origin)
            report(f"正在填寫目的地 {itinerary.destination}。")
            select_airport(page, "destination", itinerary.destination)

            stage = "選擇去程日期"
            report(f"正在選擇去程日期 {itinerary.departure:%Y/%m/%d}。")
            select_departure(page, itinerary.departure, report)
            expect(page.get_by_text(re.compile(r"^1\s*成人\s*-\s*0\s*兒童\s*-\s*0\s*嬰兒$")).filter(
                visible=True,
            )).to_be_visible()

            stage = "送出搜尋"
            search_button = find_search_button(page)
            expect(search_button).to_be_enabled()
            report(f"已核對航線、日期及旅客人數，{BEFORE_SEARCH_MS // 1_000} 秒後送出搜尋。")
            page.wait_for_timeout(BEFORE_SEARCH_MS)
            check_access(page, denied)
            submit_search(page, report)
            report("已送出虎航搜尋，正在等候航班結果頁。")
            page.wait_for_timeout(AFTER_SEARCH_MS)
            check_access(page, denied)
            page.wait_for_url(
                lambda url: urlsplit(url).hostname == BOOKING_HOST
                and urlsplit(url).path.rstrip("/") == RESULT_PATH,
                wait_until="domcontentloaded",
                timeout=35_000,
            )
            stage = "讀取航班結果"
            report("正在分段捲動並讀取虎航航班卡片。")
            return read_cards(page, itinerary, denied, report)
        except (BrowserTimeout, AssertionError) as error:
            if not page.is_closed():
                check_access(page, denied)
            raise SearchError(f"台灣虎航在「{stage}」未能完成。") from error


def main():
    parser = argparse.ArgumentParser(description="用台灣虎航專用 Chrome 手動登入，或查詢單程、1 位成人的直飛航班。")
    parser.add_argument("--search", metavar="YYYY-MM-DD", help="填表查詢指定出發日")
    parser.add_argument("--origin", default=DEFAULT_ORIGIN, help="出發機場代碼，預設 TPE")
    parser.add_argument("--destination", default=DEFAULT_DESTINATION, help="目的地機場代碼，預設 NRT")
    args = parser.parse_args()
    if args.search is None:
        return open_member_window()
    try:
        itinerary = parse_itinerary(args.search, origin=args.origin, destination=args.destination)
    except ValueError as error:
        parser.error(str(error))
    try:
        flights, complete = search_one_way(itinerary)
    except SearchError as error:
        print(f"查詢未完成｜{error}", file=sys.stderr)
        return 1
    except BrowserError:
        print("無法使用虎航專用 Chrome。請確認已安裝 Chrome，且沒有其他虎航專用視窗在使用此設定檔。", file=sys.stderr)
        return 1

    print(f"{itinerary.departure}｜{itinerary.origin} → {itinerary.destination}｜台灣虎航｜單程 1 位成人")
    for flight in flights:
        if flight.sold_out:
            price = "官網顯示售罄"
        elif flight.amount is not None:
            price = f"{flight.currency} {flight.amount}（官網卡片價）"
        else:
            price = "官網卡片未顯示可辨識價格"
        print(f"  {flight.number}  {flight.departure} → {flight.arrival}  {price}")
    if not complete:
        print("已達捲動上限，以下筆數只包含目前讀到的結果。", file=sys.stderr)
    print(f"共讀到 {len(flights)} 筆直飛航班")
    return 0 if complete else 1


if __name__ == "__main__":
    raise SystemExit(main())
