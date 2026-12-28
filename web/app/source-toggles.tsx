"use client";

// 首頁查詢與每日排程分別保存來源設定。

import { useEffect, useState } from "react";
import { isAirline, type Airline, type SourceSetting } from "../lib/query";

const readError = "目前無法讀取查詢來源設定。";

async function readSettings(response: Response): Promise<SourceSetting[]> {
  const body = await response.json().catch(() => ({})) as { sources?: SourceSetting[]; error?: string };
  if (!response.ok || !Array.isArray(body.sources)) throw new Error(body.error ?? readError);
  return body.sources.filter((source) => isAirline(source.key));
}

export function useSourceSettings() {
  const [sources, setSources] = useState<SourceSetting[]>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    fetch("/api/sources", { cache: "no-store" })
      .then(readSettings)
      .then((next) => { if (active) setSources(next); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : readError); });
    return () => { active = false; };
  }, []);

  async function toggle(key: Airline) {
    if (!sources || saving) return;
    const enabled = sources
      .filter((source) => (source.key === key ? !source.enabled : source.enabled))
      .map((source) => source.key);
    if (!enabled.length) {
      setError("請至少開啟一個查詢來源。");
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      const response = await fetch("/api/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      setSources(await readSettings(response));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "目前無法更新查詢來源設定。");
    } finally {
      setSaving(false);
    }
  }

  const enabled = sources?.filter((source) => source.enabled).map((source) => source.key);
  return { sources, enabled, saving, error, toggle };
}

export function SourceToggles({ settings, disabled }: {
  settings: ReturnType<typeof useSourceSettings>;
  disabled: boolean;
}) {
  const { sources, saving, error, toggle } = settings;
  return (
    <fieldset className="source-toggles" disabled={disabled || saving || !sources} aria-busy={saving}>
      <legend>查詢來源</legend>
      {sources ? (
        <div className="source-options">
          {sources.map((source) => (
            <label key={source.key} className="source-switch">
              <input type="checkbox" role="switch" checked={source.enabled} onChange={() => toggle(source.key)} />
              <span className={"source-dot code-" + source.key} aria-hidden="true" />
              <span>{source.name}</span>
            </label>
          ))}
        </div>
      ) : !error && <p className="source-note">讀取設定中…</p>}
      <p className="source-note">開關會立即儲存。至少需開啟一個來源。</p>
      {sources?.some((source) => source.key === "tigerair") && (
        <p className="source-note">虎航限單程、1 位成人。每日排程可在排程頁另選航空公司。</p>
      )}
      {error && <p className="card-error" role="alert">{error}</p>}
    </fieldset>
  );
}
