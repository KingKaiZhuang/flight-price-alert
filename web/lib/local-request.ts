// 檢查 API 的主機與來源，限定由本機頁面送出。

export function isLocalRequest(request: Request): boolean {
  const host = request.headers.get("host")?.toLowerCase() ?? "";
  const origin = request.headers.get("origin");
  // 主機可為 localhost 或 IPv4 回送位址。有來源標頭時也須符合相同主機與連接埠。
  return /^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(host) && (!origin || origin === "http://" + host);
}
