// 在伺服器端讀取本機票價歷史，再交由走勢頁繪製。

import { ChartNoAxesCombined } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { currentUserId } from "../../auth";
import { runPythonModule } from "../../lib/python";
import type { HistoryCheck } from "../../lib/query";
import { PageHeading } from "../page-heading";
import { HistoryPanel } from "./history-panel";

export const metadata: Metadata = { title: "票價走勢｜FlightScrap" };
// 每次開啟頁面時讀取最新的本機紀錄。
export const dynamic = "force-dynamic";

async function readHistory(userId: string): Promise<HistoryCheck[] | null> {
  try {
    // Python 直接從本機主庫輸出資料，開啟此頁不會向航空官網查票。
    const { stdout } = await runPythonModule("web_history", [userId], {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 10_000,
    });
    const { checks } = JSON.parse(stdout) as { checks: HistoryCheck[] };
    return Array.isArray(checks) ? checks : null;
  } catch (error) {
    console.error("FlightScrap could not read history:", error);
    return null;
  }
}

export default async function HistoryPage() {
  const userId = await currentUserId();
  const checks = userId ? await readHistory(userId) : null;

  return (
    <main className="shell-width main-content">
      <PageHeading title="票價走勢" icon={<ChartNoAxesCombined size={25} />} />
      {!userId ? (
        <section className="history-card history-empty" aria-label="歷史紀錄狀態">
          <h2>請登入以查看個人查詢紀錄</h2>
          <Link className="history-link" href="/account">前往帳號頁登入</Link>
        </section>
      ) : checks === null ? (
        <section className="history-card history-empty" aria-label="歷史紀錄狀態">
          <h2>目前無法讀取歷史紀錄</h2>
          <p>請確認網頁使用的 Python 環境，以及終端機中的錯誤訊息。</p>
        </section>
      ) : checks.length ? (
        <HistoryPanel checks={checks} />
      ) : (
        <section className="history-card history-empty" aria-label="歷史紀錄狀態">
          <h2>目前沒有查詢紀錄</h2>
          <p>完成查詢後，票價會出現在這裡。相同行程累積兩次有報價的查詢後，可查看價差。</p>
          <Link className="history-link" href="/">前往機票查詢 →</Link>
        </section>
      )}
    </main>
  );
}
