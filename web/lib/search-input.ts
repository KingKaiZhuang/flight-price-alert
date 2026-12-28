// 在伺服器驗證查價表單。

import { isAdults, isBudget, isDeparture, type SearchInput } from "./query";
import { parseRoute, routeError } from "./route";

export function validateSearchInput(value: unknown): SearchInput | { error: string } {
  const input = value as Partial<Record<keyof SearchInput | "returnDate", unknown>> | null;
  if (!isDeparture(input?.departure) || !isBudget(input?.budget)) {
    return { error: "請輸入有效的出發日期及正整數預算。" };
  }
  const route = parseRoute(input.origin, input.destination);
  if (!route) return { error: routeError };

  const adults = input.adults === undefined ? 1 : input.adults;
  if (!isAdults(adults)) return { error: "成人數請選擇 1 至 9 人。" };
  if (input.returnDate != null) return { error: "目前僅支援單程查價，請移除回程日期。" };
  return { ...route, departure: input.departure, adults, budget: input.budget };
}
