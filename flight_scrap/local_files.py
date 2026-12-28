# 集中定義專案、本機資料的路徑，以及安全更新設定檔的方法。

import os
from pathlib import Path
from tempfile import NamedTemporaryFile


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = PROJECT_ROOT / "data"


# 與 Next.js 相同的優先順序：程序環境變數、web/.env.local、web/.env。
ENV_FILES = (PROJECT_ROOT / "web" / ".env.local", PROJECT_ROOT / "web" / ".env")


def env_value(name):
    if name in os.environ:
        return os.environ[name]
    # 每日排程由系統直接啟動 Python，沒有網頁伺服器載入的設定，改讀網頁的設定檔。
    for path in ENV_FILES:
        try:
            lines = path.read_text(encoding="utf-8-sig").splitlines()
        except OSError:
            continue
        for line in lines:
            key, sep, value = line.strip().partition("=")
            if sep and key.strip().removeprefix("export ").strip() == name:
                value = value.strip()
                if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                    value = value[1:-1]
                return value
    return ""


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(dir=path.parent, prefix=".flightscrap-", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(data)
        # 先在同一個資料夾寫完暫存檔，再整份取代原設定。
        temporary.replace(path)
    # 完成或失敗後，清理尚未移走的暫存檔。
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
