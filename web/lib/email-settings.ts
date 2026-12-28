// 讀取或切換登入帳號的 Email 通知偏好。

import { runPythonModule } from "./python";

export type EmailSettings = {
  address: string | null;
  verified: boolean;
  enabled: boolean;
  configured: boolean;
};

export async function runEmailSettings(userId: string, enabled?: boolean) {
  const action = enabled === undefined ? "status" : enabled ? "enable" : "disable";
  const { stdout } = await runPythonModule("web_email", [action, userId], { timeout: 15_000 });
  return JSON.parse(stdout) as EmailSettings | { error: string };
}
