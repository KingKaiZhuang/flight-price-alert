"use client";

// 呈現每日排程設定、最近一次執行結果與 Email 通知狀態。

import { Bell, CalendarDays, Clock3, SlidersHorizontal } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { airlines, type Airline, isAdults, isDeparture, money, parseBudget, taipeiToday } from "../../lib/query";
import { hasPublishedNonstop } from "../../lib/nonstop-routes";
import { defaultRoute, routeCode } from "../../lib/route";
import type { ScheduleInput, ScheduleResponse, ScheduleStatus } from "../../lib/schedule";
import { FareFields } from "../fare-fields";
import { RouteFields } from "../route-fields";
import { useRouteSelection } from "../route-selection";

const dateTime = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei", dateStyle: "short", timeStyle: "short", hourCycle: "h23",
});

export function SchedulePanel({ initial }: { initial: ScheduleResponse }) {
  const { selected, updateRoute } = useRouteSelection();
  const [status, setStatus] = useState<ScheduleStatus>(
    "error" in initial ? { task: null, lastRun: null, emailReady: false, availableAirlines: ["starlux"] } : initial,
  );
  const [error, setError] = useState("error" in initial ? initial.error : "");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [today, setToday] = useState("");
  const { task, lastRun, availableAirlines } = status;
  const [adults, setAdults] = useState(task?.adults ?? 1);
  const [sources, setSources] = useState<Airline[]>(task?.airlines ?? ["starlux"]);
  const tigerairBound = availableAirlines.includes("tigerair");
  const tigerairTrip = adults === 1;
  const sourceError = !sources.length ? "請至少選擇一家航空公司。"
    : sources.includes("tigerair") && !tigerairBound ? "請以綁定虎航專用瀏覽器的帳號登入，或取消勾選虎航。"
    : sources.includes("tigerair") && !tigerairTrip ? "虎航限單程、1 位成人。請調整行程或取消勾選虎航。"
    : "";
  // 優先使用目前選擇的航線，沒有選擇時以已儲存的排程為準。
  const route = selected ?? task ?? defaultRoute;
  const routeReady = hasPublishedNonstop(route);
  // 用台北日期判斷行程是否結束，再決定狀態標籤。
  const expired = Boolean(task && today && task.departure < today);
  const needsUpdate = Boolean(task?.returnDate && !expired);
  const scheduleState = !task ? "idle" : expired ? "expired" : needsUpdate ? "paused" : task.enabled ? "active" : "paused";
  const lastSources = lastRun?.airlines ?? ["starlux"];
  const runState = !lastSources.length ? "已略過" : !lastRun ? "尚無紀錄" : lastRun.completed === null
    ? lastRun.detail ? "已中斷" : "查詢中"
    : lastRun.completed >= lastSources.length ? "已完成" : lastRun.completed > 0 ? "部分完成" : "未取得報價";

  useEffect(() => setToday(taipeiToday()), []);

  // 儲存與暫停共用這個請求流程，收到伺服器回覆後才更新狀態。
  async function change(fields: { action: "pause" } | (ScheduleInput & { action: "save" })) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      });
      const result = await response.json() as ScheduleResponse;
      if ("error" in result) throw new Error(result.error);
      if (!response.ok) throw new Error("無法更新排程。");
      setStatus(result);
      setNotice(fields.action === "save" ? "已儲存並啟用每日排程。" : "已暫停每日排程。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "無法更新排程。");
    } finally {
      setSaving(false);
    }
  }

  // 驗證日期、成人數和預算後，再把行程送給本機排程 API。
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sourceError || saving) return;
    const { origin, destination } = route;
    if (destination === null || !routeReady) {
      setNotice("");
      setError("請選擇直飛目的地。");
      return;
    }
    const fields = new FormData(event.currentTarget);
    const selectedDeparture = fields.get("departure");
    const budget = parseBudget(fields.get("budget"));
    const adults = Number(fields.get("adults"));
    if (!isDeparture(selectedDeparture) ||
        !isAdults(adults) || budget === null) {
      setNotice("");
      setError("請確認行程日期、成人數及整筆預算。");
      return;
    }
    void change({
      action: "save", departure: selectedDeparture,
      adults, budget, time: String(fields.get("time")),
      origin, destination, airlines: sources,
    });
  }

  return (
    <div className="schedule-layout">
      <section className="search-card" aria-labelledby="schedule-settings">
        <header className="panel-heading">
          <span className="panel-icon"><SlidersHorizontal size={19} aria-hidden="true" /></span>
          <h2 id="schedule-settings">單程排程設定</h2>
        </header>
        {needsUpdate && <p className="form-notice">舊排程含回程日期，已略過自動查價。請確認單程預算後重新儲存。</p>}
        <form onSubmit={submit} aria-busy={saving}>
          <fieldset disabled={saving} className="schedule-fields">
            <RouteFields route={route} updateRoute={(update) => updateRoute(update, task ?? defaultRoute)} />
            <label className="field">
              <span>每天查價時間（台北）</span>
              <input type="time" name="time" defaultValue={task?.time ?? "09:00"} required />
            </label>
            <label className="field departure-field">
              <span>出發日期</span>
              <input type="date" name="departure" min={today || undefined} defaultValue={task?.departure} required />
            </label>
            <FareFields adults={task?.adults} budget={task?.budget} onAdultsChange={setAdults} />
            <fieldset className="source-toggles">
              <legend>每日查價航空公司</legend>
              <div className="source-options">
                {(["starlux", "tigerair"] as const).map((key) => {
                  const checked = sources.includes(key);
                  const disabled = key === "tigerair" && !checked && (!tigerairBound || !tigerairTrip);
                  return (
                    <label key={key} className="source-switch">
                      <input type="checkbox" name="airlines" value={key} checked={checked} disabled={disabled}
                        onChange={() => {
                          setNotice("");
                          setSources((previous) => previous.includes(key)
                            ? previous.filter((item) => item !== key) : [...previous, key]);
                        }} />
                      <span className={"source-dot code-" + key} aria-hidden="true" />
                      <span>{airlines[key].name}</span>
                    </label>
                  );
                })}
              </div>
              <p className="source-note">可複選，儲存後生效。首頁的查詢來源可另外設定。</p>
              <p className="source-note">{tigerairBound
                ? "虎航限單程、1 位成人。排程會開啟專用 Chrome，登入逾期時需手動登入。"
                : "請使用已綁定虎航專用瀏覽器的 Google 帳號登入，才能選擇虎航。"}</p>
              {sourceError && <p className="card-error" role="alert">{sourceError}</p>}
            </fieldset>
            <div className="schedule-actions">
              <motion.button className="submit" type="submit" disabled={!routeReady || Boolean(sourceError)} whileTap={saving ? undefined : { scale: 0.98 }}>
                {saving ? "處理中…" : task?.enabled && !expired ? "更新排程" : "儲存並啟用"}
              </motion.button>
              {task?.enabled && !expired && <button className="secondary-button" type="button" onClick={() => void change({ action: "pause" })}>暫停排程</button>}
            </div>
          </fieldset>
          {error && <p className="form-notice" role="alert">{error}</p>}
          {notice && (
            <motion.p className="schedule-notice" role="status" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}>{notice}</motion.p>
          )}
        </form>
      </section>
      <section className="history-card schedule-status" aria-labelledby="schedule-status">
        <header className="panel-heading">
          <span className="panel-icon"><CalendarDays size={19} aria-hidden="true" /></span>
          <h2 id="schedule-status">執行狀態</h2>
        </header>
        <div className="task-summary">
          <span className="schedule-state" data-state={scheduleState}>
            {expired ? "行程已結束" : needsUpdate ? "待更新" : task?.enabled ? "已啟用" : task ? "已暫停" : "error" in initial ? "狀態待確認" : "尚未設定"}
          </span>
          {task && (
            <>
              <p className="task-time">每天 {task.time}<small>（台北）</small></p>
              <p>{routeCode(task)} · {task.returnDate ? "舊排程" : "單程"} · {task.departure}</p>
              <p>查詢航空公司 · {task.airlines.map((key) => airlines[key].name).join("、") || "目前未開啟來源"}</p>
              <p>{task.adults} 位成人 · 預算 {money(task.budget)}</p>
            </>
          )}
        </div>
        <div className="schedule-last">
          <div className="schedule-status-heading">
            <h3><Clock3 size={16} aria-hidden="true" /> 最近一次自動查價</h3>
            <span className="status-chip" data-state={runState === "已完成" ? "result" : undefined}>{runState}</span>
          </div>
          {lastRun ? (
            <>
              <p>{routeCode(lastRun)} · <time dateTime={lastRun.startedAt}>{dateTime.format(new Date(lastRun.startedAt))}</time></p>
              {Boolean(lastRun.airlines?.length) && <p>{lastSources.map((key) => airlines[key].name).join("、")}</p>}
              {lastRun.completed !== null && lastSources.length > 0 && <p>完成 {lastRun.completed} / {lastSources.length} 個來源</p>}
              {lastRun.detail && <p>{lastRun.detail}</p>}
            </>
          ) : <p>尚無此行程的自動查價紀錄。</p>}
        </div>
        <div className="schedule-last">
          <div className="schedule-status-heading">
            <h3><Bell size={16} aria-hidden="true" /> Email 通知</h3>
            <span className="status-chip" data-state={status.emailReady ? "result" : undefined}>
              {status.emailReady ? "已設定" : "尚未設定"}
            </span>
          </div>
          {!status.emailReady && (
            <p>請以 Google 帳號登入，在 <Link href="/account" prefetch={false}>帳號頁</Link> 開啟 Email 通知後，重新儲存排程。</p>
          )}
          <p>星宇以含稅總價、虎航以可售航班卡片價比對新台幣預算。兩家都符合時合併寄送。</p>
        </div>
        <p className="pacing-note">查價時間到時，電腦需開機、清醒且保持登入。錯過時段會等下次排程。</p>
        <Link className="history-link" href="/history" prefetch={false}>查看票價走勢 →</Link>
      </section>
    </div>
  );
}
