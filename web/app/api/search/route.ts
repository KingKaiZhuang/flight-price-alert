// 接收查價表單，啟動 Python 並逐行串流回傳查價進度。

import { createInterface } from "node:readline";
import { currentUserId } from "../../../auth";
import { isLocalRequest } from "../../../lib/local-request";
import { spawnPythonModule } from "../../../lib/python";
import type { QueryEvent, SearchInput } from "../../../lib/query";
import { validateSearchInput } from "../../../lib/search-input";

export const runtime = "nodejs";

const encoder = new TextEncoder();
// 記錄目前網頁伺服器是否已有查價，跨程序互斥由 Python 的查價鎖負責。
let activeSearch = false;

function queryStream(
  { departure, adults, budget, origin, destination }: SearchInput, userId: string,
): ReadableStream<Uint8Array> {
  let connected = true;
  return new ReadableStream({
    start(controller) {
      activeSearch = true;
      const send = (event: QueryEvent) => {
        if (connected) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      // 把已驗證的行程欄位交給 Python 的網頁查價入口。
      const child = spawnPythonModule("web_query", [departure, String(budget), "", String(adults), origin, destination, userId]);

      let receivedTerminalEvent = false;
      let stderr = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-4000);
      });

      createInterface({ input: child.stdout }).on("line", (line) => {
        try {
          const event = JSON.parse(line) as QueryEvent;
          if (!event || typeof event.type !== "string") return;
          if (event.type === "done" || event.type === "fatal") receivedTerminalEvent = true;
          send(event);
        } catch {
          // Python 每行輸出一筆 JSON，略過無法解析的其他輸出。
        }
      });

      // 依序查詢已開啟的來源，超過十五分鐘時回報逾時並停止這輪查價。
      const timer = setTimeout(() => {
        if (!receivedTerminalEvent) {
          receivedTerminalEvent = true;
          send({ type: "fatal", message: "查詢逾時。請稍後再試。" });
        }
        child.kill();
      }, 900_000);

      child.once("error", (error) => {
        receivedTerminalEvent = true;
        console.error("FlightScrap could not launch Python:", error);
        send({ type: "fatal", message: "無法啟動 Python。請確認 python 已加入 PATH。" });
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        activeSearch = false;
        if (!receivedTerminalEvent) {
          console.error("FlightScrap Python exited without a result:", code, stderr);
          send({ type: "fatal", message: "Python 查詢中斷。請檢查終端機的錯誤訊息。" });
        }
        if (connected) controller.close();
      });
    },
    // 前端停止讀取後，停止推送事件並讓本輪查價自行結束。
    cancel() {
      connected = false;
    },
  });
}

// 先檢查來源與輸入格式，通過後才啟動查價。
export async function POST(request: Request) {
  if (!isLocalRequest(request)) {
    return Response.json({ error: "請從 FlightScrap 本機頁面送出查詢。" }, { status: 403 });
  }
  const userId = await currentUserId();
  if (!userId) {
    return Response.json({ error: "請先使用 Google 帳號登入，再查詢票價。" }, { status: 401 });
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "查詢需要 JSON 格式。" }, { status: 415 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "查詢格式有誤。" }, { status: 400 });
  }
  const input = validateSearchInput(body);
  if ("error" in input) return Response.json(input, { status: 400 });
  if (activeSearch) {
    return Response.json({ error: "已有一筆查詢進行中，請等它完成。" }, { status: 409 });
  }
  return new Response(queryStream(input, userId), {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
