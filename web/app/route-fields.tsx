"use client";

// 提供出發地、目的地與機場交換按鈕，供查價和排程共用。

import { ArrowLeftRight } from "lucide-react";
import { motion } from "motion/react";
import { hasPublishedNonstop } from "../lib/nonstop-routes";
import { airports, airportsByRegion, isAirport, reverseRoute, type Airport, type RouteDraft } from "../lib/route";
import type { UpdateRoute } from "./route-selection";

function AirportOptions({ include }: { include?: (airport: Airport) => boolean }) {
  return Array.from(airportsByRegion, ([region, codes]) => {
    const choices = include ? codes.filter(include) : codes;
    return choices.length > 0 && (
      <optgroup key={region} label={region}>
        {choices.map((code) => <option key={code} value={code}>{code} · {airports[code].name}</option>)}
      </optgroup>
    );
  });
}

function reverseNonstop({ origin, destination }: RouteDraft) {
  if (destination === null) return null;
  const reversed = reverseRoute({ origin, destination });
  return hasPublishedNonstop(reversed) ? reversed : null;
}

export function RouteFields({ route, updateRoute }: { route: RouteDraft; updateRoute: UpdateRoute }) {
  function changeOrigin(origin: string) {
    if (!isAirport(origin)) return;
    updateRoute(({ destination }) => {
      // 只有新出發機場也飛原目的地時，才沿用選擇。
      const next = { origin, destination };
      return hasPublishedNonstop(next) ? next : { origin, destination: null };
    });
  }

  function changeDestination(destination: string) {
    if (!isAirport(destination)) return;
    updateRoute((current) => {
      const next = { ...current, destination };
      return hasPublishedNonstop(next) ? next : current;
    });
  }

  const canSwap = hasPublishedNonstop(route) && reverseNonstop(route) !== null;

  return (
    <div className="route-fields">
      <label className="field">
        <span>出發機場</span>
        <select name="origin" value={route.origin} onChange={(event) => changeOrigin(event.target.value)}>
          <AirportOptions />
        </select>
      </label>
      <motion.button
        className="swap-route"
        type="button"
        aria-label="交換出發地與目的地"
        title="交換出發地與目的地"
        disabled={!canSwap}
        onClick={() => updateRoute((current) => reverseNonstop(current) ?? current)}
        whileTap={{ scale: .93 }}
      >
        <ArrowLeftRight size={20} aria-hidden="true" />
      </motion.button>
      <label className="field">
        <span>目的地</span>
        <select name="destination" required value={hasPublishedNonstop(route) ? route.destination ?? "" : ""} onChange={(event) => changeDestination(event.target.value)}>
          <option value="" disabled hidden>請選擇直飛目的地</option>
          <AirportOptions include={(destination) => hasPublishedNonstop({ origin: route.origin, destination })} />
        </select>
      </label>
    </div>
  );
}
