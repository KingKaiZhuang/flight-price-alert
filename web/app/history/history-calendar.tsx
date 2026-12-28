"use client";

import { DayPicker, TZDate } from "@daypicker/react";
import { zhTW } from "@daypicker/react/locale/zh-TW";
import "@daypicker/react/style.css";

export const HISTORY_TIME_ZONE = "Asia/Taipei";
const dateKeyFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: HISTORY_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});
const dayLabelFormat = new Intl.DateTimeFormat("zh-TW", {
  timeZone: HISTORY_TIME_ZONE, year: "numeric", month: "long", day: "numeric", weekday: "long",
});

export function historyDay(date: Date): string {
  const parts = Object.fromEntries(dateKeyFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join("-");
}

function calendarDate(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return TZDate.tz(HISTORY_TIME_ZONE, year, month - 1, day);
}

export function HistoryCalendar({ day, daysWithChecks, selectDay }: {
  day: string;
  daysWithChecks: string[];
  selectDay: (day: string) => void;
}) {
  const datesWithChecks = daysWithChecks.map(calendarDate);
  const selected = calendarDate(day);
  // 以完整年度為範圍，讓跨年切換時能保留月份，也能查看尚無紀錄的明年。
  const firstYear = datesWithChecks[0]?.getFullYear() ?? selected.getFullYear();
  const lastYear = Math.max(
    datesWithChecks.at(-1)?.getFullYear() ?? selected.getFullYear(),
    TZDate.tz(HISTORY_TIME_ZONE).getFullYear() + 1,
  );

  function changeMonth(month: Date) {
    // 優先顯示該月最後一個查過的出發日，若當月尚未查過則選擇月初。
    const first = historyDay(month);
    const prefix = first.slice(0, 7);
    selectDay(daysWithChecks.findLast((date) => date.startsWith(prefix)) ?? first);
  }

  return (
    <section className="history-card history-calendar" aria-labelledby="history-calendar-title">
      <header>
        <h2 id="history-calendar-title">航班出發日期</h2>
        <p>依你查詢的航班出發日標記，圓點代表查過該日的票價。</p>
      </header>
      <DayPicker
        mode="single"
        required
        locale={zhTW}
        timeZone={HISTORY_TIME_ZONE}
        selected={selected}
        month={selected}
        onMonthChange={changeMonth}
        startMonth={TZDate.tz(HISTORY_TIME_ZONE, firstYear, 0, 1)}
        endMonth={TZDate.tz(HISTORY_TIME_ZONE, lastYear, 11, 1)}
        captionLayout="dropdown"
        navLayout="after"
        labels={{
          labelPrevious: () => "上個月",
          labelNext: () => "下個月",
          labelMonthDropdown: () => "月份",
          labelYearDropdown: () => "年份",
          labelDayButton: (date, modifiers) => {
            const label = dayLabelFormat.format(date);
            return label + (modifiers.checked ? "，有查價紀錄" : "") + (modifiers.selected ? "，已選取" : "");
          },
        }}
        modifiers={{ checked: datesWithChecks }}
        modifiersClassNames={{ checked: "history-calendar-checked" }}
        onSelect={(date) => selectDay(historyDay(date))}
      />
    </section>
  );
}
