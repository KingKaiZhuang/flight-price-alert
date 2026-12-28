"use client";

// 由使用者開啟或關閉寄往本人 Google 信箱的通知。

import { useState } from "react";
import type { EmailSettings } from "../../lib/email-settings";

export function EmailSettingsPanel({ initial }: { initial: EmailSettings }) {
  const [settings, setSettings] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();

  async function toggle() {
    setBusy(true);
    setNotice(undefined);
    try {
      const response = await fetch("/api/email-notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !settings.enabled }),
      });
      const data = await response.json() as EmailSettings | { error: string };
      if ("error" in data) throw new Error(data.error);
      if (!response.ok) throw new Error("目前無法更新 Email 通知設定。");
      setSettings(data);
      setNotice({ text: data.enabled ? "已開啟 Email 通知。" : "已關閉 Email 通知。" });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "目前無法更新 Email 通知設定。", error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="account-card history-card" aria-labelledby="email-settings-heading">
      <h2 id="email-settings-heading">票價 Email 通知</h2>
      <p>星宇以含稅總價、虎航以官網卡片價比對新台幣預算。兩家同時低於預算時，會合併寄一封信。</p>
      {settings.verified ? (
        <p>{settings.enabled ? "已開啟" : "已關閉"} · 收件信箱 {settings.address}</p>
      ) : (
        <p>請以有已驗證信箱的 Google 帳號重新登入。</p>
      )}
      {!settings.configured && <p>FlightScrap 的 Gmail 寄件帳號尚未設定。</p>}
      {(settings.verified || settings.enabled) && (
        <div>
          <button className="secondary-button" type="button" disabled={busy} onClick={toggle}>
            {settings.enabled ? "關閉 Email 通知" : "開啟 Email 通知"}
          </button>
        </div>
      )}
      {notice && <p className={notice.error ? "form-notice" : undefined} role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </section>
  );
}
