"use client";

import { useEffect, useState } from "react";

type LogEntry = { id: number; checkedAt: string; source: string; kind: string; message: string };

const labels: Record<string, string> = {
  started: "開始",
  searching: "查詢中",
  waiting: "等候",
  result: "取得報價",
  tigerair_cards: "取得航班",
  no_direct: "無直飛",
  cooldown: "暫停",
  unsupported: "暫不支援",
  warning: "注意",
  finished: "完成",
  error: "未完成",
  fatal: "中斷",
};

export function LogsPanel() {
  const [logs, setLogs] = useState<LogEntry[]>();
  const [source, setSource] = useState("");
  const [error, setError] = useState("");
  const sources = Array.from(new Set(logs?.map((entry) => entry.source)));
  const visibleLogs = logs?.filter((entry) => !source || entry.source === source);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh() {
      try {
        const response = await fetch("/api/logs", { cache: "no-store", signal: controller.signal });
        const body = await response.json() as { logs?: LogEntry[]; error?: string };
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          setLogs(undefined);
          setError(body.error ?? "請先登入。");
          return;
        }
        if (!response.ok || !Array.isArray(body.logs)) throw new Error(body.error);
        setLogs(body.logs);
        setError("");
      } catch {
        if (!controller.signal.aborted) setError("目前無法讀取查價 Log，將自動重試。");
      }
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, 4000);
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <section className="history-card log-panel" aria-label="查價紀錄">
      <div className="log-toolbar">
        <p>最近 300 筆 · 台北時間 · 每 4 秒更新</p>
        <label className="field">
          <span>來源</span>
          <select value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="">全部來源</option>
            {sources.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
      </div>
      {error && <p className="card-error" role="status">{error}</p>}
      {visibleLogs?.length ? (
        <ol className="log-list">
          {visibleLogs.map((entry) => (
            <li key={entry.id}>
              <time dateTime={entry.checkedAt}>{entry.checkedAt.slice(0, 19).replace("T", " ")}</time>
              <span>{entry.source}</span>
              <span className="status-chip" data-state={entry.kind === "warning" ? "error" : entry.kind}>
                {labels[entry.kind] ?? "進度"}
              </span>
              <p>{entry.message}</p>
            </li>
          ))}
        </ol>
      ) : !error && <p role="status">{logs ? "目前沒有符合條件的查價紀錄。" : "正在讀取查價紀錄…"}</p>}
    </section>
  );
}
