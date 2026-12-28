// 在伺服器端呼叫 Python 排程入口，整理回傳結果與錯誤。

import { runPythonModule } from "./python";
import type { ScheduleResponse } from "./schedule";

export async function runSchedule(args: string[]): Promise<ScheduleResponse> {
  try {
    const { stdout, stderr } = await runPythonModule("schedule", args, { timeout: 24_000 });
    if (stderr.trim()) console.error(stderr.trim());
    return JSON.parse(stdout) as ScheduleResponse;
  } catch (error) {
    console.error("FlightScrap could not access the system scheduler:", error);
    return { error: "無法讀取每日排程，請查看啟動網頁的終端機。" };
  }
}
