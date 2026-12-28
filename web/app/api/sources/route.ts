// 讀取或更新本機的查詢來源開關，只接受本機頁面的請求。

import { currentUserId } from "../../../auth";
import { isLocalRequest } from "../../../lib/local-request";
import { isAirline, type Airline } from "../../../lib/query";
import { runSourceSettings } from "../../../lib/sources";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

async function respond(enabled?: Airline[]) {
  try {
    const result = await runSourceSettings(await currentUserId(), enabled);
    return Response.json(result, { status: "error" in result ? 422 : 200, headers });
  } catch (error) {
    console.error("FlightScrap could not read source settings:", error);
    return Response.json({ error: "目前無法讀取或更新查詢來源設定。" }, { status: 500, headers });
  }
}

export async function GET(request: Request) {
  if (!isLocalRequest(request)) {
    return Response.json({ error: "請從 FlightScrap 本機頁面讀取設定。" }, { status: 403 });
  }
  return respond();
}

export async function POST(request: Request) {
  if (!isLocalRequest(request)) {
    return Response.json({ error: "請從 FlightScrap 本機頁面更新設定。" }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "查詢來源設定需要 JSON 格式。" }, { status: 415 });
  }
  const body = await request.json().catch(() => null) as { enabled?: unknown } | null;
  const enabled = body?.enabled;
  if (!Array.isArray(enabled) || !enabled.every(isAirline) || new Set(enabled).size !== enabled.length) {
    return Response.json({ error: "查詢來源格式有誤。" }, { status: 400 });
  }
  if (!enabled.length) {
    return Response.json({ error: "請至少開啟一個查詢來源。" }, { status: 400 });
  }
  return respond(enabled);
}
