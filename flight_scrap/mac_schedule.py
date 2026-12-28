"""透過每位使用者的 macOS LaunchAgent 檢查並啟動每日查價。"""

import hashlib
import json
import os
import plistlib
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .common import saved_route
from .local_files import DATA_DIR, PROJECT_ROOT, atomic_write


# 以專案路徑產生排程識別，讓不同專案副本各自使用。
LABEL = "com.flightscrap.daily." + hashlib.sha256(str(PROJECT_ROOT).casefold().encode()).hexdigest()[:12]
PROFILE = DATA_DIR / "macos_schedule.json"
MODULE_ARGUMENTS = ["-B", "-X", "utf8", "-m", "flight_scrap.mac_schedule"]


def read_profile():
    try:
        profile = json.loads(PROFILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except ValueError:
        raise ValueError("本機排程設定無法讀取，請重新儲存排程。") from None
    fields = {"enabled", "firstDay", "time", "departure", "returnDate", "adults", "budget"}
    if not isinstance(profile, dict) or not fields <= profile.keys():
        raise ValueError("本機排程設定不完整，請重新儲存排程。")
    profile["origin"], profile["destination"] = saved_route(profile)
    return profile


def write_profile(settings):
    atomic_write(PROFILE, json.dumps(settings).encode("utf-8"))


def launchctl(*args):
    return subprocess.run(["/bin/launchctl", *args], capture_output=True, timeout=5)


def domain():
    return f"gui/{os.getuid()}"


def is_loaded():
    return launchctl("print", f"{domain()}/{LABEL}").returncode == 0


# 新增排程前核對同名工作是否屬於目前專案。
def install_agent():
    path = Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"
    # LaunchAgent 每 30 秒檢查一次，實際查價時間由 tick 判斷。
    config = {
        "Label": LABEL,
        "ProgramArguments": [sys.executable, *MODULE_ARGUMENTS],
        "WorkingDirectory": str(PROJECT_ROOT),
        "RunAtLoad": True,
        "StartInterval": 30,
    }
    loaded = is_loaded()
    if path.exists():
        with path.open("rb") as stream:
            existing = plistlib.load(stream)
        if (
            existing.get("Label") != LABEL
            or existing.get("WorkingDirectory") != str(PROJECT_ROOT)
            or existing.get("ProgramArguments", [])[1:] != MODULE_ARGUMENTS
        ):
            raise OSError("同名 LaunchAgent 不屬於此 FlightScrap 專案。")
    elif loaded:
        raise OSError("已有同名 LaunchAgent，無法確認其來源。")

    if loaded:
        return
    atomic_write(path, plistlib.dumps(config))
    result = launchctl("bootstrap", domain(), str(path))
    if result.returncode:
        raise OSError(result.stderr.decode("utf-8", errors="replace").strip() or "LaunchAgent 啟動失敗。")


def read_task():
    settings = read_profile()
    if settings and settings["enabled"]:
        settings["enabled"] = is_loaded()
    return settings


def save_task(settings, first_day):
    install_agent()
    profile = {**settings, "enabled": True, "firstDay": first_day.isoformat()}
    write_profile(profile)
    return profile


# 暫停時關閉本機設定中的啟用狀態，供下次重新啟用。
def pause_task():
    settings = read_profile()
    if settings and settings["enabled"]:
        settings["enabled"] = False
        write_profile(settings)
    return settings


def tick():
    settings = read_profile()
    if not settings or not settings["enabled"]:
        return 0
    # 只有在排程有效日期內，且台北時間與設定相符時才查價。
    now = datetime.now(timezone(timedelta(hours=8)))
    if not (settings["firstDay"] <= now.date().isoformat() <= settings["departure"]):
        return 0
    if now.strftime("%H:%M") != settings["time"]:
        return 0

    from .scheduled_run import run

    return run(settings["departure"], settings["returnDate"] or "", str(settings["adults"]), str(settings["budget"]),
               origin=settings["origin"], destination=settings["destination"], user_id=settings.get("userId"),
               airlines=settings.get("airlines"))


if __name__ == "__main__":
    raise SystemExit(tick())
