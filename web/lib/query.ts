// 定義查價輸入、報價和串流事件的型別，以及共用驗證與格式化方法。

import carrierNames from "./carrier-names.json";
import type { Route } from "./route";

// 目前可查價的來源，與 Python 的 AIRLINES 保持一致。
export const airlines = {
  starlux: { name: "星宇航空", code: "JX" },
  tigerair: { name: "台灣虎航", code: "IT" },
} as const;

export type Airline = keyof typeof airlines;

export function isAirline(value: unknown): value is Airline {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(airlines, value);
}

// 查詢來源開關的狀態，key 與 Python 的 AIRLINES 相同。
export type SourceSetting = { key: Airline; name: string; enabled: boolean };

// 依原航空名稱呈現已儲存的票價。
export const historyAirlines = {
  ...airlines,
  evaair: { name: "長榮航空", code: "BR" },
  google_flights: { name: "Google Flights", code: "GF" },
  china_airlines: { name: "中華航空", code: "CI" },
} as const;

export type HistoryAirline = keyof typeof historyAirlines;

export type FlightLeg = {
  number: string;
  departure_time: string;
  arrival_time: string;
  carrier?: string;
};

const carrierTranslations = new Map(Object.entries(carrierNames));

export function carrierName(leg: Partial<FlightLeg>): string {
  const carrier = leg.carrier?.trim() ?? "";
  const key = carrier.toLowerCase().replace(/\s+/g, " ");
  const code = leg.number?.slice(0, 2).toLowerCase();
  return carrierTranslations.get(`${key}:${code}`) ?? carrierTranslations.get(key) ?? carrier;
}

export function flightName(leg: Partial<FlightLeg>): string {
  const name = carrierName(leg);
  const carrier = leg.carrier?.trim();
  const label = carrier && name !== carrier ? `${name}（${carrier}）` : name;
  return [label, leg.number].filter(Boolean).join(" ");
}

export type Currency = "TWD" | "JPY";

// 早期票價只有新台幣欄位，新版則保存官網金額、幣別與回程資料。
export type Fare = FlightLeg & {
  tax_included: boolean;
  separate_tickets?: boolean;
  return_leg?: FlightLeg | null;
} & ({ amount: number; currency: Currency; twd: number | null } | { amount?: undefined; currency?: undefined; twd: number });

export type SearchInput = Route & { departure: string; adults: number; budget: number };

export type HistoryCheck = Route & {
  airline: HistoryAirline;
  departure: string;
  returnDate: string | null;
  adults: number;
  checkedAt: string;
  confirmedTwd: number | null;
  confirmedFlight: string | null;
  displayTwd: number | null;
  displayFlight: string | null;
  budgetTwd: string | null;
  fares: Fare[] | null;
};

const amount = new Intl.NumberFormat("zh-TW");

export function money(value: number | bigint, currency: Currency = "TWD"): string {
  return (currency === "JPY" ? "JPY " : "NT$") + amount.format(value);
}

export function fareAmount(fare: Fare): number {
  return fare.amount ?? fare.twd;
}

export function fareCurrency(fare: Fare): Currency {
  return fare.currency ?? "TWD";
}

export function fareLabel(confirmed: boolean, roundtrip: boolean): string {
  if (confirmed) return "成人含稅總價";
  return roundtrip ? "去回程卡片價相加" : "航班卡片價";
}

export const cardFareNotice = "航班卡片價僅供參考，整筆含稅總價以官網訂位摘要為準。";

type LastConfirmedFare = { twd: number; checkedAt: string; flight: string | null };

// 查價 API 依事件種類回傳進度、航班結果、通知狀態或整輪完成資訊。
export type QueryEvent =
  | { type: "sources"; airlines: Airline[] }
  | { type: "waiting"; airline: Airline; name: string; seconds: number }
  | { type: "cooldown"; airline: Airline; name: string; seconds: number; lastConfirmedFare?: LastConfirmedFare }
  | { type: "searching"; airline: Airline; name: string; message?: string }
  | { type: "error"; airline: Airline; name: string; message: string; seconds?: number; blocked?: boolean; lastConfirmedFare?: LastConfirmedFare }
  | { type: "unsupported"; airline: Airline; name: string; message: string }
  | { type: "no_direct"; airline: Airline; name: string; message: string; checkedAt?: string; warning?: string | null }
  | {
      type: "tigerair_cards";
      airline: "tigerair";
      name: string;
      flights: {
        number: string;
        departure: string;
        arrival: string;
        currency: string | null;
        amount: string | null;
        sold_out: boolean;
      }[];
      warning: string | null;
    }
  | {
      type: "result";
      airline: Airline;
      name: string;
      fares: Fare[];
      checkedAt: string;
      previousTwd: number | null;
      cached?: boolean;
      warning: string | null;
    }
  | { type: "fatal"; message: string }
  | { type: "email"; sent: boolean; message: string }
  | { type: "done"; completed: number };

export type AirlineEvent = Extract<QueryEvent, { airline: Airline }>;

// 以台北時區決定今天，讓前端與 Python 使用相同的日期基準。
export function taipeiToday(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts();
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === name)?.value;
  return [part("year"), part("month"), part("day")].join("-");
}

export function isDeparture(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < taipeiToday()) {
    return false;
  }
  // 將日期轉回原格式，排除像二月三十日這類會被自動進位的日期。
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isBudget(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// 先核對數字與千分位格式，再轉成可安全比較的正整數。
export function parseBudget(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(text)) return null;
  const budget = Number(text.replaceAll(",", ""));
  return isBudget(budget) ? budget : null;
}

export function isAdults(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 9;
}

// 只從同幣別且已確認含稅的報價挑出最低價。
export function lowestConfirmed(fares: Fare[], currency: Currency): Fare | undefined {
  return fares.reduce<Fare | undefined>((lowest, fare) => {
    return fare.tax_included && fareCurrency(fare) === currency
      && (!lowest || fareAmount(fare) < fareAmount(lowest)) ? fare : lowest;
  }, undefined);
}
