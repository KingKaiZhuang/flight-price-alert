// 定義排程設定、執行紀錄與 Email 通知狀態的網頁資料格式。

import type { Airline, SearchInput } from "./query";
import type { Route } from "./route";

export type ScheduleInput = SearchInput & { time: string; airlines: Airline[] };
// 尚未建立排程或尚無執行紀錄時，對應欄位使用 null。
export type ScheduleStatus = {
  availableAirlines: Airline[];
  // 舊版排程仍可能有回程日，僅用來提示使用者重新儲存。
  task: (ScheduleInput & { enabled: boolean; returnDate: string | null }) | null;
  // 排程綁定的帳號已開啟 Email 通知，且本機已設定寄件信箱。
  emailReady: boolean;
  lastRun: (Route & {
    airlines: Airline[] | null;
    startedAt: string;
    finishedAt: string | null;
    completed: number | null;
    detail: string | null;
  }) | null;
};

export type ScheduleResponse = ScheduleStatus | { error: string };
