"use client";

// 共用內頁標題，並顯示目前選擇的航線或該頁預設的航線。

import type { ReactNode } from "react";
import { defaultRoute, routeDescription, type Route } from "../lib/route";
import { useRouteSelection } from "./route-selection";

export function PageHeading({
  icon,
  title,
  fallback = defaultRoute,
  showRoute = true,
}: {
  icon: ReactNode;
  title: string;
  fallback?: Route;
  showRoute?: boolean;
}) {
  const { selected } = useRouteSelection();
  return (
    <header className="page-heading">
      <span className="heading-icon" aria-hidden="true">{icon}</span>
      <div>
        <h1>{title}</h1>
        {showRoute && <p>{routeDescription(selected ?? fallback)}</p>}
      </div>
    </header>
  );
}
