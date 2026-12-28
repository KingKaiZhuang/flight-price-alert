// 在伺服器端讀取或切換查詢來源開關，網頁、命令列共用同一組設定。

import { runPythonModule } from "./python";
import type { Airline, SourceSetting } from "./query";

export type SourceSettings = { sources: SourceSetting[] } | { error: string };

export async function runSourceSettings(userId: string | undefined, enabled?: readonly Airline[]) {
  const args = enabled === undefined ? ["status", userId ?? ""] : ["set", enabled.join(","), userId ?? ""];
  const { stdout } = await runPythonModule("web_sources", args, { timeout: 15_000 });
  return JSON.parse(stdout) as SourceSettings;
}
