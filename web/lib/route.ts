// 讀取網頁與 Python 共用的機場清單，提供航線驗證與顯示文字。

import airports from "./airports.json";

export { airports };

export type Airport = keyof typeof airports;
export type Route = { origin: Airport; destination: Airport };
// 切換出發機場後，目的地可能需要重新選擇。
export type RouteDraft = { origin: Airport; destination: Airport | null };

const airportCodes = Object.keys(airports) as Airport[];
export const airportsByRegion = new Map<string, Airport[]>();
for (const code of airportCodes) {
  const region = airports[code].region;
  const codes = airportsByRegion.get(region);
  if (codes) codes.push(code);
  else airportsByRegion.set(region, [code]);
}
export const hubAirport = "TPE";
export const defaultRoute: Route = { origin: hubAirport, destination: "NRT" };
export const routeError = "請選擇兩個不同的機場。";

export function isAirport(value: unknown): value is Airport {
  return typeof value === "string" && Object.hasOwn(airports, value);
}

// 舊請求省略兩端機場時使用預設航線，其餘請求須選擇兩個不同的機場。
export function parseRoute(origin: unknown, destination: unknown): Route | null {
  if (origin === undefined && destination === undefined) return defaultRoute;
  if (!isAirport(origin) || !isAirport(destination) || origin === destination) return null;
  return { origin, destination };
}

// 交換出發與抵達機場，供表單及回程方向使用。
export function reverseRoute(route: Route): Route {
  return { origin: route.destination, destination: route.origin };
}

export function routeCode({ origin, destination }: Route) {
  return `${origin} → ${destination}`;
}

export function routeTitle({ origin, destination }: RouteDraft) {
  return destination ? `${airports[origin].city}飛${airports[destination].city}` : `從${airports[origin].city}出發`;
}

export function routeDescription({ origin, destination }: RouteDraft) {
  const departure = `${airports[origin].name} ${origin}`;
  return destination ? `${departure} → ${airports[destination].name} ${destination}` : departure;
}
