// 依公開航線資料核對去程方向，並保留已確認無直飛航線的替代機場。

import publishedRoutes from "./nonstop-destinations.json";
import verifiedRoutes from "./nonstop-routes.json";
import { isAirport, type Airport, type Route, type RouteDraft } from "./route";

const destinations: Record<Airport, readonly string[]> = publishedRoutes.destinations;

export function hasPublishedNonstop({ origin, destination }: RouteDraft): boolean {
  return destination !== null && destinations[origin].includes(destination);
}

export function nonstopAlternative({ origin, destination }: RouteDraft): Route | null {
  if (destination === null) return null;
  for (const rule of verifiedRoutes) {
    if (!isAirport(rule.alternateAirport)) continue;
    if (origin === rule.airport && rule.otherAirports.includes(destination)) {
      const alternative = { origin: rule.alternateAirport, destination };
      return hasPublishedNonstop(alternative) ? alternative : null;
    }
    if (destination === rule.airport && rule.otherAirports.includes(origin)) {
      const alternative = { origin, destination: rule.alternateAirport };
      return hasPublishedNonstop(alternative) ? alternative : null;
    }
  }
  return null;
}
