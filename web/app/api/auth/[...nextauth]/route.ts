// 將 Google 回呼與工作階段請求交給 Auth.js。

import type { NextRequest } from "next/server";
import { handlers, googleAuthUrl } from "../../../../auth";

function authUnavailable() {
  return Response.json({ error: "尚未設定 Google 登入。" }, { status: 503 });
}

export function GET(request: NextRequest) {
  return googleAuthUrl() ? handlers.GET(request) : authUnavailable();
}

export function POST(request: NextRequest) {
  return googleAuthUrl() ? handlers.POST(request) : authUnavailable();
}
