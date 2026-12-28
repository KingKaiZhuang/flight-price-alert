"use client";

// 管理互動地球的載入狀態、靜態備援與回到航線按鈕。

import { RotateCcw } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { defaultRoute, hubAirport, routeCode, routeDescription, type Airport, type RouteDraft } from "../../lib/route";
import type { mountGlobe } from "./globe-scene";

const staticMaps: Partial<Record<Airport, string>> = {
  NRT: "/route-globe-static.webp",
  KIX: "/route-globe-static-kix.webp",
  NGO: "/route-globe-static-ngo.webp",
  FUK: "/route-globe-static-fuk.webp",
  CTS: "/route-globe-static-cts.webp",
  OKA: "/route-globe-static-oka.webp",
};

export function RouteGlobe({ route }: { route: RouteDraft }) {
  const surface = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof mountGlobe>>(null);
  const currentRoute = useRef(defaultRoute);
  const [mode, setMode] = useState<"loading" | "interactive" | "static">("loading");
  // 已繪製的航線使用靜態圖，其餘航線以當前機場代碼顯示簡圖。
  const { origin, destination } = route;
  const displayMode = destination === null ? "pending" : mode;
  const staticMap = origin === hubAirport && destination ? staticMaps[destination]
    : destination === hubAirport ? staticMaps[origin] : undefined;
  const staticPreview = staticMap
    ? <Image src={staticMap} fill unoptimized alt="" className="globe-static" />
    : <div className="globe-static-route" aria-hidden="true">
        <strong>{origin}</strong>{destination && <><span>→</span><strong>{destination}</strong></>}
      </div>;

  useEffect(() => {
    // 保留最新航線，延後載入的地球也能從正確航線開始。
    if (destination === null) return;
    const complete = { origin, destination };
    currentRoute.current = complete;
    scene.current?.setRoute(complete);
  }, [origin, destination]);

  useEffect(() => {
    let disposed = false;
    const fallback = () => {
      if (!disposed) setMode("static");
    };

    async function load() {
      try {
        const { mountGlobe } = await import("./globe-scene");
        if (disposed || !surface.current || !overlay.current) return;
        scene.current = mountGlobe(
          surface.current, overlay.current, currentRoute.current,
          () => { if (!disposed) setMode("interactive"); },
          fallback,
        );
        if (!scene.current) fallback();
      } catch {
        fallback();
      }
    }

    // 在瀏覽器較空閒時載入地球，讓首頁表單可以先操作。
    const stopIdle = typeof requestIdleCallback === "function"
      ? (() => {
        const id = requestIdleCallback(() => void load(), { timeout: 1_100 });
        return () => cancelIdleCallback(id);
      })()
      : (() => {
        const id = setTimeout(() => void load(), 160);
        return () => clearTimeout(id);
      })();

    return () => {
      disposed = true;
      stopIdle();
      scene.current?.destroy();
      scene.current = null;
    };
  }, []);

  return (
    <figure className="route-globe" data-mode={displayMode} aria-label={routeDescription(route) + " 航線示意"}>
      <div className="globe-stage">
        <canvas ref={surface} className="globe-surface" aria-hidden="true" />
        <canvas ref={overlay} className="globe-overlay" aria-hidden="true" />
        {(displayMode === "static" || displayMode === "pending") && staticPreview}
        <noscript>{staticPreview}</noscript>
      </div>
      <figcaption className="globe-caption">
        <span>{destination ? `航線示意 · ${routeCode({ origin, destination })}` : "選擇目的地以顯示航線"}</span>
        {displayMode === "interactive" && (
          <button className="globe-reset" type="button" onClick={() => scene.current?.reset()}>
            <RotateCcw size={15} aria-hidden="true" />
            回到航線
          </button>
        )}
      </figcaption>
    </figure>
  );
}
