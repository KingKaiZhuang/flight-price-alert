// 送出查價請求並逐筆讀取伺服器回傳的進度。

import type { QueryEvent, SearchInput } from "./query";

export class SearchRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function streamSearch(search: SearchInput, onEvent: (event: QueryEvent) => void) {
  const response = await fetch("/api/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(search),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new SearchRequestError(body.error ?? "目前無法送出查詢。", response.status);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("無法讀取查詢結果。");

  const decoder = new TextDecoder();
  let buffer = "";
  let terminal = false;

  function acceptLine(line: string) {
    if (!line.trim()) return;
    const event = JSON.parse(line) as QueryEvent;
    onEvent(event);
    terminal ||= event.type === "done" || event.type === "fatal";
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) acceptLine(line);
      if (done) break;
    }
    acceptLine(buffer);
  } finally {
    reader.releaseLock();
  }
  if (!terminal) throw new Error("連線提前中斷，已收到的結果會留在畫面上。");
}
