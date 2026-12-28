// 只讀取目前登入帳號的查價 Log。

import { currentUserId } from "../../../auth";
import { isLocalRequest } from "../../../lib/local-request";
import { runPythonModule } from "../../../lib/python";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  if (!isLocalRequest(request)) {
    return Response.json({ error: "請從 FlightScrap 本機頁面讀取查價紀錄。" }, { status: 403, headers });
  }
  const userId = await currentUserId();
  if (!userId) {
    return Response.json({ error: "請先用 Google 帳號登入。" }, { status: 401, headers });
  }
  try {
    const { stdout } = await runPythonModule("query_logs", [userId], { timeout: 12_000 });
    return Response.json(JSON.parse(stdout), { headers });
  } catch {
    return Response.json({ error: "目前無法讀取查價 Log。" }, { status: 500, headers });
  }
}
