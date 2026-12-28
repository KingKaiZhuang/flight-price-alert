"""集中管理航空訂位頁共用的瀏覽器、等待時間與 HTML 解析。"""

from contextlib import contextmanager
from time import sleep

from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright

from .common import AccessBlocked, SearchError


# 操作間隔使用毫秒，送出前的等待時間使用秒。
BROWSER_ACTION_DELAY_MS = 2_000
BEFORE_SUBMIT_SECONDS = 8


@contextmanager
def browser_page(*, headless=True, action_delay_ms=BROWSER_ACTION_DELAY_MS, locale="zh-TW", maximize=False):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel="chrome", headless=headless, slow_mo=action_delay_ms,
            args=["--start-maximized"] if maximize else None,
        )
        try:
            page = browser.new_page(locale=locale, timezone_id="Asia/Taipei", no_viewport=maximize)
            page.set_default_timeout(12_000)
            yield page
        # 無論查價成功或中斷，都關閉這次開啟的瀏覽器。
        finally:
            browser.close()


def scroll_control_into_view(control):
    # 按鈕超出畫面時，先平滑捲入視窗，避免點擊時直接跳到遠處。
    control.evaluate("""element => {
        const bounds = element.getBoundingClientRect();
        if (bounds.top >= 0 && bounds.bottom <= window.innerHeight) return;
        return new Promise(resolve => {
            const finish = () => {
                document.removeEventListener("scrollend", finish, true);
                window.clearTimeout(timeout);
                resolve();
            };
            const timeout = window.setTimeout(finish, 1200);
            document.addEventListener("scrollend", finish, true);
            element.scrollIntoView({behavior: "smooth", block: "center", inline: "nearest"});
        });
    }""")


def pause_before_search(seconds=BEFORE_SUBMIT_SECONDS):
    sleep(seconds)


def parse_html(html):
    return BeautifulSoup(html, "html.parser")


# 把換行與多餘空白合併，便於核對官網欄位。
def node_text(node):
    return " ".join(node.get_text(" ", strip=True).split())


# 從回應狀態或頁面標題辨識拒絕存取，將冷卻資訊交回查價流程。
def check_booking_page(page, status, retry_after=None, *, page_name="官網訂位頁"):
    if status == 403:
        raise AccessBlocked(f"{page_name}拒絕存取（HTTP 403），無法取得票價。", retry_after, status=status)
    if status == 429:
        raise AccessBlocked(f"{page_name}暫時限制查詢（HTTP 429），無法取得票價。", retry_after, status=status)
    if status >= 400:
        raise SearchError(f"{page_name}回傳 HTTP {status}，無法取得票價。")
    title = parse_html(page.content()).title
    if title is not None and node_text(title).lower() == "access denied":
        raise AccessBlocked(f"{page_name}拒絕存取，無法取得票價。")
