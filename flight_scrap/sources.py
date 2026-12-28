"""保存要查詢的網站來源，讓網頁、命令列共用同一組開關。"""

import json

from .local_files import DATA_DIR, atomic_write


SOURCES_PATH = DATA_DIR / "sources.json"


class SourceError(ValueError):
    pass


# 只記錄關閉的來源，日後新增的來源預設會被查詢。
def disabled_sources(known, path=None):
    try:
        data = json.loads((path or SOURCES_PATH).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return set()
    except (OSError, ValueError):
        # 設定檔損壞時查詢全部來源，避免排程靜默停止。
        return set()
    disabled = data.get("disabled") if isinstance(data, dict) else None
    if not isinstance(disabled, list):
        return set()
    return {key for key in disabled if key in known}


def enabled_sources(known, path=None):
    disabled = disabled_sources(known, path)
    enabled = tuple(key for key in known if key not in disabled)
    return enabled or tuple(known)


def save_enabled(known, enabled, path=None):
    requested = set(enabled)
    if requested - set(known):
        raise SourceError("不認得的查詢來源。")
    if not requested:
        raise SourceError("請至少開啟一個查詢來源。")
    disabled = [key for key in known if key not in requested]
    atomic_write(path or SOURCES_PATH, json.dumps({"disabled": disabled}, ensure_ascii=False).encode("utf-8"))
    return enabled_sources(known, path)
