"use client";

// 呈現主要頁面的導覽，並標示目前所在頁面。

import { CalendarClock, ChartNoAxesCombined, CircleUserRound, ListChecks, Plane, Search } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const navigation = [
  { href: "/", label: "機票查詢", Icon: Search },
  { href: "/history", label: "票價走勢", Icon: ChartNoAxesCombined },
  { href: "/schedule", label: "每日排程", Icon: CalendarClock },
  { href: "/logs", label: "查價 Log", Icon: ListChecks },
  { href: "/account", label: "帳號", Icon: CircleUserRound },
];

export function SiteHeader() {
  // 依實際路徑設定目前頁面的無障礙提示與選取動畫。
  const pathname = usePathname();
  return (
    <header className="topbar">
      <div className="shell-width topbar-inner">
        <Link className="wordmark" href="/" aria-label="FlightScrap 首頁">
          <span className="brand-icon"><Plane size={19} aria-hidden="true" /></span>
          FlightScrap
        </Link>
        <nav className="top-nav" aria-label="主選單">
          {navigation.map(({ href, label, Icon }) => (
            <Link
              className="top-link"
              href={href}
              key={href}
              prefetch={href === "/" ? undefined : false}
              aria-current={pathname === href ? "page" : undefined}
            >
              {pathname === href && <motion.span className="nav-selection" layoutId="nav-selection" aria-hidden="true" />}
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
