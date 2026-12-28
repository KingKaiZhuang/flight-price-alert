// 只接受本機登入者更新自己的 Email 通知偏好。

import { currentUserId } from "../../../auth";
import { runEmailSettings } from "../../../lib/email-settings";
import { isLocalRequest } from "../../../lib/local-request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isLocalRequest(request)) {
    return Response.json({ error: "請從 FlightScrap 本機頁面更新 Email 設定。" }, { status: 403 });
  }
  const userId = await currentUserId();
  if (!userId) return Response.json({ error: "請先使用 Google 帳號登入。" }, { status: 401 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Email 設定需要 JSON 格式。" }, { status: 415 });
  }

  const body = await request.json().catch(() => null) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") {
    return Response.json({ error: "Email 通知狀態格式有誤。" }, { status: 400 });
  }
  try {
    const result = await runEmailSettings(userId, body.enabled);
    return Response.json(result, {
      status: "error" in result ? 422 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("FlightScrap could not update email preferences:", error);
    return Response.json({ error: "目前無法更新 Email 通知設定。" }, { status: 500 });
  }
}
