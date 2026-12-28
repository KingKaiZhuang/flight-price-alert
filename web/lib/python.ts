// 統一 Next.js 啟動 Python 模組的工作目錄、編碼與程序選項。

import { execFile, spawn } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";

export const projectRoot = resolve(process.cwd(), "..");
const pythonOptions = { cwd: projectRoot, windowsHide: true };
const execute = promisify(execFile);

// 有指定 Python 路徑時優先使用，否則從系統 PATH 尋找。
function pythonExecutable() {
  return process.env.FLIGHTSCRAP_PYTHON?.trim() || "python";
}

function pythonArgs(moduleName: string, args: readonly string[]) {
  return ["-B", "-X", "utf8", "-m", `flight_scrap.${moduleName}`, ...args];
}

// 需要完整輸出的操作使用這個入口，帳號資料可透過標準輸入交給 Python。
export function runPythonModule(
  moduleName: string, args: readonly string[], options: { timeout: number; maxBuffer?: number; input?: string },
) {
  const { input, ...limits } = options;
  const pending = execute(pythonExecutable(), pythonArgs(moduleName, args), {
    ...pythonOptions, ...limits, encoding: "utf8",
  });
  if (input !== undefined && pending.child.stdin) {
    // 子程序提前結束時，由 execute 回報失敗。
    pending.child.stdin.on("error", () => {});
    pending.child.stdin.end(input, "utf8");
  }
  return pending;
}

// 查價需要即時進度，因此讓伺服器持續讀取子程序的輸出。
export function spawnPythonModule(moduleName: string, args: readonly string[]) {
  return spawn(pythonExecutable(), pythonArgs(moduleName, args), {
    ...pythonOptions, stdio: ["ignore", "pipe", "pipe"],
  });
}
