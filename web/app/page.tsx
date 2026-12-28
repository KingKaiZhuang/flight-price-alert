"use client";

// 組成首頁的航線預覽與查票表單，兩者共用同一組機場。

import { ArrowDown, ArrowRight } from "lucide-react";
import { hasPublishedNonstop } from "../lib/nonstop-routes";
import { airports, defaultRoute, routeDescription, routeTitle } from "../lib/route";
import { SearchPanel } from "./search-panel";
import { useRouteSelection } from "./route-selection";
import { RouteGlobe } from "./route/route-globe";

export default function Home() {
  const { selected, updateRoute } = useRouteSelection();
  // 尚未選擇時使用桃園飛成田。切換航點只更新預覽，由表單送出查詢。
  const route = selected ?? defaultRoute;
  const preview = { ...route, destination: hasPublishedNonstop(route) ? route.destination : null };
  return (
    <main className="shell-width main-content home-layout">
      <section className="route-hero" aria-labelledby="page-title">
        <div className="hero-content">
          <h1 id="page-title">{routeTitle(preview)}</h1>
          <div className="route-diagram" role="group" aria-label={routeDescription(preview)}>
            <div className="airport">
              <strong>{route.origin}</strong>
              <span>{airports[route.origin].label}</span>
            </div>
            {preview.destination && (
              <>
                <ArrowRight className="route-arrow" aria-hidden="true" />
                <div className="airport airport-arrival">
                  <strong>{preview.destination}</strong>
                  <span>{airports[preview.destination].label}</span>
                </div>
              </>
            )}
          </div>
          <p className="trip-details">單程直飛 · 經濟艙</p>
          <a className="hero-action" href="#lookup">開始查價 <ArrowDown size={16} aria-hidden="true" /></a>
        </div>
      </section>

      <RouteGlobe route={preview} />
      <SearchPanel route={route} updateRoute={(update) => updateRoute(update)} />
    </main>
  );
}
