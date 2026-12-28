"""組合票價通知信：HTML 版給一般信箱閱讀，純文字版給不顯示 HTML 的收件軟體。"""

from dataclasses import dataclass
from html import escape

from .common import AIRPORTS, flight_name


WEEKDAYS = "一二三四五六日"
ACCENT = "#393fc3"
INK = "#1f2333"
SUBTLE = "#6b7085"
LINE = "#e3e6ef"
SAVING = "#18794e"

# 通知信提供航空官網的訂位連結。
BOOKING_SITES = {
    "tigerair": ("前往虎航官網查價", "https://booking.tigerairtw.com/zh-TW/index"),
    "starlux": ("前往星宇官網訂位", "https://www.starlux-airlines.com/zh-TW"),
}


@dataclass(frozen=True)
class FareEmail:
    subject: str
    text: str
    html: str


def day_label(day):
    return f"{day:%Y/%m/%d}（{WEEKDAYS[day.weekday()]}）"


def short_day(day):
    return f"{day.month}/{day.day}"


def money(amount):
    return f"NT${amount:,}"


def price_basis(fare):
    return "含稅總價" if fare.tax_included else "官網卡片價（稅費待確認）"


def leg_rows(itinerary, fare):
    rows = [("去程", itinerary.departure, itinerary.origin, itinerary.destination, fare)]
    if fare.return_leg and itinerary.return_date:
        rows.append(("回程", itinerary.return_date, itinerary.destination, itinerary.origin, fare.return_leg))
    return rows


def fare_email(itinerary, budget, fares):
    """fares 為 (航空代號, 顯示名稱, 報價)，依價格由低到高呈現。"""
    fares = sorted(fares, key=lambda item: item[2].twd)
    cheapest = fares[0][2].twd
    route = f"{itinerary.origin}→{itinerary.destination}"
    dates = short_day(itinerary.departure)
    if itinerary.return_date:
        dates += f"–{short_day(itinerary.return_date)}"
    names = "、".join(name for _, name, _ in fares)
    subject = f"FlightScrap｜{route} {dates} {names}低於預算，最低 {money(cheapest)}"
    return FareEmail(subject, plain_text(itinerary, budget, fares), html_body(itinerary, budget, fares))


def plain_text(itinerary, budget, fares):
    origin = f"{AIRPORTS[itinerary.origin]} {itinerary.origin}"
    destination = f"{AIRPORTS[itinerary.destination]} {itinerary.destination}"
    trip = "來回" if itinerary.return_date else "單程"
    lines = [
        "FlightScrap 找到低於預算的票價",
        "",
        f"{origin} → {destination}（{trip}）",
        f"去程 {day_label(itinerary.departure)}",
    ]
    if itinerary.return_date:
        lines.append(f"回程 {day_label(itinerary.return_date)}")
    lines.append(f"{itinerary.adults} 位成人｜整筆預算 {money(budget)}")
    for airline, name, fare in fares:
        lines += ["", f"■ {name}　{price_basis(fare)} {money(fare.twd)}（比預算低 {money(budget - fare.twd)}）"]
        for label, _, start, end, leg in leg_rows(itinerary, fare):
            lines.append(f"  {label} {flight_name(leg)}　{start} {leg.departure_time} → {end} {leg.arrival_time}")
        if fare.separate_tickets:
            lines.append("  ※ 去回程需分開購票")
        link = BOOKING_SITES.get(airline)
        if link:
            lines.append(f"  {link[0]}：{link[1]}")
    lines += [
        "",
        "星宇採含稅總價，虎航採官網卡片價。實際總價以訂位頁為準。",
        "各家航空分別通知一次，票價回到預算以上後再跌破預算才會再通知。可到 FlightScrap 帳號頁關閉 Email 通知。",
    ]
    return "\n".join(lines)


def html_body(itinerary, budget, fares):
    e = escape
    trip = "來回" if itinerary.return_date else "單程"
    dates = day_label(itinerary.departure)
    if itinerary.return_date:
        dates += f" – {day_label(itinerary.return_date)}"
    cards = "".join(fare_card(itinerary, budget, *item) for item in fares)
    count = f"共 {len(fares)} 個來源低於預算" if len(fares) > 1 else "有 1 個來源低於預算"
    return f"""<!DOCTYPE html>
<html lang="zh-Hant-TW">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FlightScrap 票價通知</title></head>
<body style="margin:0;padding:0;background:#f3f4f8;">
<div style="display:none;max-height:0;overflow:hidden;">{e(itinerary.origin)} → {e(itinerary.destination)} {e(dates)}，最低報價 {money(fares[0][2].twd)}，比預算低 {money(budget - fares[0][2].twd)}。</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f8;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;border:1px solid {LINE};font-family:'Noto Sans TC','PingFang TC','Microsoft JhengHei',Arial,sans-serif;color:{INK};">
  <tr><td style="padding:18px 24px;background:{ACCENT};border-radius:16px 16px 0 0;color:#ffffff;font-size:15px;font-weight:700;letter-spacing:.3px;">✈ FlightScrap 票價通知</td></tr>
  <tr><td style="padding:24px 24px 8px;">
    <div style="font-size:22px;font-weight:700;line-height:1.4;">找到低於預算的票價</div>
    <div style="margin-top:4px;font-size:14px;color:{SUBTLE};">{e(count)}</div>
  </td></tr>
  <tr><td style="padding:12px 24px 4px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7fb;border-radius:12px;">
      <tr>
        <td style="padding:16px 0 4px 18px;width:42%;"><div style="font-size:26px;font-weight:700;">{e(itinerary.origin)}</div><div style="font-size:13px;color:{SUBTLE};">{e(AIRPORTS[itinerary.origin])}</div></td>
        <td align="center" style="padding:16px 0 4px;font-size:20px;color:{ACCENT};">{"⇄" if itinerary.return_date else "→"}</td>
        <td align="right" style="padding:16px 18px 4px 0;width:42%;"><div style="font-size:26px;font-weight:700;">{e(itinerary.destination)}</div><div style="font-size:13px;color:{SUBTLE};">{e(AIRPORTS[itinerary.destination])}</div></td>
      </tr>
      <tr><td colspan="3" style="padding:10px 18px 16px;font-size:13px;color:{SUBTLE};line-height:1.7;">
        {e(trip)}｜{e(dates)}<br>{itinerary.adults} 位成人｜整筆預算 <b style="color:{INK};">{money(budget)}</b>
      </td></tr>
    </table>
  </td></tr>
  {cards}
  <tr><td style="padding:16px 24px 24px;font-size:12px;line-height:1.7;color:{SUBTLE};border-top:1px solid {LINE};">
    星宇採含稅總價，虎航採官網卡片價。實際總價以訂位頁為準。<br>
    各家航空分別通知一次，票價回到預算以上後再跌破預算才會再通知。<br>
    不想再收到通知，可到 FlightScrap 帳號頁關閉 Email 通知。
  </td></tr>
</table>
</td></tr>
</table>
</body>
</html>"""


def fare_card(itinerary, budget, airline, name, fare):
    e = escape
    legs = "".join(
        f"""<tr>
          <td style="padding:6px 0;width:44px;vertical-align:top;"><span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#eef0fb;color:{ACCENT};font-size:12px;font-weight:700;">{label}</span></td>
          <td style="padding:6px 0;font-size:14px;line-height:1.5;">
            <b>{e(leg.departure_time)}</b> {e(start)} → <b>{e(leg.arrival_time)}</b> {e(end)}
            <div style="font-size:12px;color:{SUBTLE};">{e(flight_name(leg))}</div>
          </td>
        </tr>"""
        for label, _, start, end, leg in leg_rows(itinerary, fare)
    )
    note = ""
    if fare.separate_tickets:
        note = f'<div style="margin-top:6px;font-size:12px;color:#a15c07;">※ 去回程需分開購票</div>'
    link = BOOKING_SITES.get(airline)
    button = ""
    if link:
        button = f"""<div style="margin-top:12px;"><a href="{e(link[1], quote=True)}" style="display:inline-block;padding:9px 16px;border-radius:10px;background:{ACCENT};color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;">{e(link[0])} →</a></div>"""
    return f"""<tr><td style="padding:12px 24px 4px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid {LINE};border-radius:12px;">
      <tr><td style="padding:16px 18px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="font-size:15px;font-weight:700;vertical-align:top;">{e(name)}</td>
            <td align="right" style="vertical-align:top;">
              <div style="font-size:22px;font-weight:700;color:{INK};">{money(fare.twd)}</div>
              <div style="font-size:12px;color:{SUBTLE};">{price_basis(fare)}</div>
            </td>
          </tr>
        </table>
        <div style="margin:8px 0 6px;"><span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#e6f4ec;color:{SAVING};font-size:12px;font-weight:700;">比預算低 {money(budget - fare.twd)}</span></div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">{legs}</table>
        {note}{button}
      </td></tr>
    </table>
  </td></tr>"""
