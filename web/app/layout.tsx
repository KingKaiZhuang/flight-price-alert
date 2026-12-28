// 設定全站文件語言、導覽，以及共用的航線和動畫狀態。

import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MotionProvider } from "./motion-provider";
import { RouteProvider } from "./route-selection";
import { SiteHeader } from "./site-header";
import "./globals.css";

export const metadata: Metadata = {
  title: "FlightScrap｜直飛機票查詢",
  description: "依航線、日期與預算查詢星宇航空與台灣虎航的直飛航班。",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-Hant-TW">
      <body>
        <MotionProvider>
          <RouteProvider>
            <SiteHeader />
            {children}
          </RouteProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
