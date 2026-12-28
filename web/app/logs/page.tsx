// 查價 Log 後台。

import { ListChecks } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { currentUserId } from "../../auth";
import { PageHeading } from "../page-heading";
import { LogsPanel } from "./logs-panel";

export const metadata: Metadata = { title: "查價 Log｜FlightScrap" };
export const dynamic = "force-dynamic";

export default async function LogsPage() {
  const userId = await currentUserId();
  return (
    <main className="shell-width main-content">
      <PageHeading title="查價 Log" icon={<ListChecks size={25} />} showRoute={false} />
      {userId ? <LogsPanel /> : (
        <section className="history-card history-empty">
          <h2>請先登入以查看查價 Log</h2>
          <Link className="history-link" href="/account">前往帳號頁登入</Link>
        </section>
      )}
    </main>
  );
}
