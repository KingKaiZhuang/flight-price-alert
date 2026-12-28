"use client";

// 集中管理頁面間共用的航線，讓首頁、走勢與排程同步。

import { createContext, useContext, useState, type ReactNode } from "react";
import { defaultRoute, type RouteDraft } from "../lib/route";

type RouteChange = (current: RouteDraft) => RouteDraft;
export type UpdateRoute = (update: RouteChange) => void;

const RouteContext = createContext<{
  selected: RouteDraft | null;
  updateRoute: (update: RouteChange, fallback?: RouteDraft) => void;
} | null>(null);

export function RouteProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<RouteDraft | null>(null);

  function updateRoute(update: RouteChange, fallback: RouteDraft = defaultRoute) {
    // 以當前狀態推算下一組航線，連續交換時也會依序套用。
    setSelected((current) => update(current ?? fallback));
  }

  return <RouteContext.Provider value={{ selected, updateRoute }}>{children}</RouteContext.Provider>;
}

export function useRouteSelection() {
  const context = useContext(RouteContext);
  if (!context) throw new Error("RouteProvider is required.");
  return context;
}
