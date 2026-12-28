"""管理此專案的每日查價，並將設定轉交 Windows 或 macOS 排程服務。"""

import hashlib
import json
import plistlib
import re
import sqlite3
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

from . import mac_schedule
from .common import DEFAULT_DESTINATION, DEFAULT_ORIGIN, TAIPEI, parse_budget, parse_itinerary, saved_route
from .local_files import PROJECT_ROOT
from .gmail import email_recipient, smtp_settings
from .query import available_airlines
from .scheduled_run import last_run, schedule_airlines


# 排程名稱含有專案路徑的雜湊值，避免不同副本共用同一工作。
TASK_NAME = "FlightScrap-Daily-" + hashlib.sha256(str(PROJECT_ROOT).casefold().encode()).hexdigest()[:12]
TASK_MARKER = "FlightScrap daily fare tracking"
TASK_NS = "http://schemas.microsoft.com/windows/2004/02/mit/task"
NOT_FOUND = 0x80070002


class SchedulerError(Exception):
    pass


def windows_command(*args):
    return subprocess.run(args, capture_output=True, timeout=8, creationflags=subprocess.CREATE_NO_WINDOW)


def require_success(result):
    if result.returncode:
        detail = result.stderr.decode("utf-8", errors="replace").strip()
        raise SchedulerError(detail or f"Windows 錯誤 0x{result.returncode & 0xFFFFFFFF:08X}")
    return result.stdout


def read_task():
    if sys.platform == "darwin":
        return mac_schedule.read_task()
    result = windows_command("schtasks.exe", "/Query", "/TN", TASK_NAME, "/XML", "/HRESULT")
    if result.returncode & 0xFFFFFFFF == NOT_FOUND:
        return None
    output = require_success(result)
    # schtasks 可能宣告使用 UTF-16，實際輸出則採用目前的 Windows 字碼頁。
    if output.startswith((b"\xff\xfe", b"\xfe\xff")):
        xml = output.decode("utf-16")
    elif b"\0" in output[:8]:
        xml = output.decode("utf-16-le")
    else:
        xml = output.decode("oem")
    document = ET.fromstring(xml)
    ns = {"t": TASK_NS}
    description = document.findtext("t:RegistrationInfo/t:Description", namespaces=ns)
    directory = document.findtext("t:Actions/t:Exec/t:WorkingDirectory", namespaces=ns)
    # 用工作說明與目錄核對這份 Windows 排程是否由目前專案建立。
    if not description or not description.startswith(TASK_MARKER + "\n") or not directory or Path(directory) != PROJECT_ROOT:
        raise SchedulerError("工作排程器內的同名工作不屬於此 FlightScrap 專案。")
    settings = json.loads(description.split("\n", 1)[1])
    settings["origin"], settings["destination"] = saved_route(settings)
    settings["enabled"] = document.findtext("t:Settings/t:Enabled", default="true", namespaces=ns) == "true"
    return settings


# 將每日查價設定交給工作排程器，保留舊版參數位置。
def task_xml(settings, start, end, sid):
    root = ET.Element("Task", xmlns=TASK_NS, version="1.2")

    def section(parent, name, **fields):
        node = ET.SubElement(parent, name)
        for field, value in fields.items():
            ET.SubElement(node, field).text = value
        return node

    section(root, "RegistrationInfo", Description=TASK_MARKER + "\n" + json.dumps(settings))
    trigger = section(
        section(root, "Triggers"), "CalendarTrigger",
        StartBoundary=start.isoformat(timespec="seconds"), EndBoundary=end.isoformat(timespec="seconds"), Enabled="true",
    )
    section(trigger, "ScheduleByDay", DaysInterval="1")
    principal = section(
        section(root, "Principals"), "Principal",
        UserId=sid, LogonType="InteractiveToken", RunLevel="LeastPrivilege",
    )
    principal.set("id", "Author")
    section(
        root, "Settings", MultipleInstancesPolicy="IgnoreNew",
        DisallowStartIfOnBatteries="false", StopIfGoingOnBatteries="false",
        # 排程執行時限與網頁查詢相同。
        StartWhenAvailable="false", Enabled="true", WakeToRun="false", ExecutionTimeLimit="PT15M",
    )
    actions = section(root, "Actions")
    actions.set("Context", "Author")
    python = Path(sys.executable)
    # Windows 有無視窗直譯器時優先使用，避免排程彈出終端機。
    windowless = python.with_name("pythonw.exe")
    arguments = subprocess.list2cmdline([
        "-B", "-X", "utf8", "-m", "flight_scrap.scheduled_run",
        settings["departure"], settings["returnDate"] or "", str(settings["adults"]), str(settings["budget"]),
        *saved_route(settings), str(settings.get("userId") or ""),
        ",".join(settings.get("airlines", ["starlux"])),
    ])
    section(actions, "Exec", Command=str(windowless if windowless.is_file() else python),
            Arguments=arguments, WorkingDirectory=str(PROJECT_ROOT))
    return ET.ElementTree(root)


def save_task(time_text, departure, returning, adults, budget, origin=DEFAULT_ORIGIN, destination=DEFAULT_DESTINATION,
              user_id=None, sources=None):
    if not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", time_text):
        raise ValueError("請輸入有效的每日查價時間。")
    itinerary = parse_itinerary(departure, returning, adults, origin, destination)
    budget_twd = parse_budget(budget)
    airlines = schedule_airlines(sources.split(",") if sources is not None else ["starlux"])
    if "tigerair" in airlines:
        if "tigerair" not in available_airlines(user_id):
            raise ValueError("請以綁定虎航專用瀏覽器的帳號儲存排程。")
        if itinerary.adults != 1:
            raise ValueError("虎航排程僅支援單程、1 位成人。")
    now = datetime.now(TAIPEI)
    hour, minute = map(int, time_text.split(":"))
    start = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    # 今天的設定時間已過時，首次查價安排在隔天。
    if start <= now:
        start += timedelta(days=1)
    if start.date() > itinerary.departure:
        raise ValueError("下次查價時間已晚於出發日，請調整行程或時間。")
    end = datetime.combine(itinerary.departure + timedelta(days=1), datetime.min.time(), tzinfo=TAIPEI)

    settings = {
        "time": time_text, "departure": departure, "returnDate": None,
        "adults": itinerary.adults, "budget": budget_twd,
        "origin": itinerary.origin, "destination": itinerary.destination,
        # 記下儲存排程的帳號，到時把票價通知寄到該帳號開啟的信箱。
        "userId": user_id or None, "airlines": list(airlines),
    }
    if sys.platform == "darwin":
        return mac_schedule.save_task(settings, start.date())

    read_task()
    ident = require_success(windows_command("whoami.exe", "/user", "/fo", "csv", "/nh"))
    sid = re.search(rb"\bS-1-\d+(?:-\d+)+\b", ident)
    if not sid:
        raise SchedulerError("無法辨識目前登入的 Windows 帳戶。")
    with TemporaryDirectory(prefix="flightscrap-") as directory:
        file = Path(directory) / "schedule.xml"
        task_xml(settings, start, end, sid[0].decode("ascii")).write(file, encoding="utf-16", xml_declaration=True)
        require_success(windows_command("schtasks.exe", "/Create", "/TN", TASK_NAME, "/XML", str(file), "/F", "/HRESULT"))
    return {**settings, "enabled": True}


# 將排程設定、最近一次執行及 Email 通知是否可寄出一起回傳。
def status(task, viewer_id=None):
    user_id = task.get("userId") if task else None
    email_ready = bool(user_id and smtp_settings() and email_recipient(user_id))
    if task:
        task = {**task, "airlines": list(schedule_airlines(task.get("airlines")))}
        task.pop("userId", None)
    return {"task": task, "lastRun": last_run(task) if task else None, "emailReady": email_ready,
            "availableAirlines": list(available_airlines(viewer_id))}


def pause_task():
    if sys.platform == "darwin":
        return mac_schedule.pause_task()
    task = read_task()
    if task and task["enabled"]:
        require_success(windows_command("schtasks.exe", "/Change", "/TN", TASK_NAME, "/Disable", "/HRESULT"))
        task["enabled"] = False
    return task


def main():
    try:
        action, *fields = sys.argv[1:] or [""]
        if sys.platform not in ("darwin", "win32"):
            raise ValueError("每日排程支援 macOS 和 Windows。")
        if action == "save" and len(fields) in (5, 7, 8, 9):
            payload = status(save_task(*fields), fields[7] if len(fields) >= 8 else None)
        elif action == "pause" and len(fields) <= 1:
            payload = status(pause_task(), *fields)
        elif action == "get" and len(fields) <= 1:
            payload = status(read_task(), *fields)
        else:
            raise ValueError("排程參數不完整。")
    except ValueError as error:
        payload = {"error": str(error)}
    except (OSError, sqlite3.Error, subprocess.SubprocessError, SchedulerError, ET.ParseError, plistlib.InvalidFileException) as error:
        print(f"FlightScrap scheduler: {error}", file=sys.stderr)
        payload = {"error": "系統排程目前無法使用，請查看啟動網頁的終端機。"}
    print(json.dumps(payload, ensure_ascii=False))


if __name__ == "__main__":
    main()
