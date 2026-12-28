// 從本機系統讀取每日排程，並提供排程頁初始狀態。

import { CalendarClock } from "lucide-react";
import type { Metadata } from "next";
import { currentUserId } from "../../auth";
import { runSchedule } from "../../lib/schedule-server";
import { PageHeading } from "../page-heading";
import { SchedulePanel } from "./schedule-panel";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "每日排程｜FlightScrap" };

export default async function SchedulePage() {
  const initial = await runSchedule(["get", (await currentUserId()) ?? ""]);
  return (
    <main className="shell-width main-content">
      <PageHeading title="每日排程" icon={<CalendarClock size={25} />} fallback={"error" in initial ? undefined : initial.task ?? undefined} />
      <SchedulePanel initial={initial} />
    </main>
  );
}
