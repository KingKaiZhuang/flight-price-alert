// 驗證本機排程請求，將儲存或暫停操作交給 Python。

import { currentUserId } from "../../../auth";
import { isLocalRequest } from "../../../lib/local-request";
import { isAirline, isAdults, isBudget, isDeparture } from "../../../lib/query";
import { parseRoute, routeError } from "../../../lib/route";
import { runSchedule } from "../../../lib/schedule-server";
import type { ScheduleInput } from "../../../lib/schedule";

export const runtime = "nodejs";

export async function POST(request: Request) {
  // 排程會修改本機系統設定，先確認請求來自本機網頁。
  if (!isLocalRequest(request)) {
    return Response.json({ error: "請從 FlightScrap 本機頁面設定排程。" }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "排程設定需要 JSON 格式。" }, { status: 415 });
  }
  let input: (Partial<ScheduleInput> & { action?: string; returnDate?: unknown }) | null;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "排程設定格式有誤。" }, { status: 400 });
  }

  const userId = await currentUserId();
  let args = ["pause", userId ?? ""];
  if (input?.action === "save") {
    const { departure, returnDate, adults, budget, time, airlines } = input;
    const route = parseRoute(input.origin, input.destination);
    if (!route) {
      return Response.json({ error: routeError }, { status: 400 });
    }
    if (returnDate != null) {
      return Response.json({ error: "目前僅支援單程排程，請移除回程日期。" }, { status: 400 });
    }
    if (!isDeparture(departure) || !isAdults(adults) || !isBudget(budget) ||
        typeof time !== "string" || !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) {
      return Response.json({ error: "請確認查價時間、出發日期、成人數及整筆預算。" }, { status: 400 });
    }
    if (!Array.isArray(airlines) || !airlines.length || !airlines.every(isAirline) ||
        new Set(airlines).size !== airlines.length) {
      return Response.json({ error: "請至少選擇一家航空公司，且不可重複。" }, { status: 400 });
    }
    if (airlines.includes("tigerair") && adults !== 1) {
      return Response.json({ error: "虎航排程僅支援單程、1 位成人。" }, { status: 400 });
    }
    // 帳號由伺服器提供，Python 儲存排程前會核對虎航專用瀏覽器的使用權。
    args = [
      "save", time, departure, "", String(adults), String(budget), route.origin, route.destination, userId ?? "", airlines.join(","),
    ];
  } else if (input?.action !== "pause") {
    return Response.json({ error: "排程操作有誤。" }, { status: 400 });
  }
  const result = await runSchedule(args);
  return Response.json(result, { status: "error" in result ? 422 : 200 });
}
