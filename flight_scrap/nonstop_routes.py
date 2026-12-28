"""讀取網頁與查價程式共用的已確認無直飛航線。"""

import json

from .local_files import PROJECT_ROOT


with (PROJECT_ROOT / "web" / "lib" / "nonstop-routes.json").open(encoding="utf-8") as source:
    NONSTOP_RULES = json.load(source)


def confirmed_no_nonstop(origin, destination):
    return any(
        (origin == rule["airport"] and destination in rule["otherAirports"])
        or (destination == rule["airport"] and origin in rule["otherAirports"])
        for rule in NONSTOP_RULES
    )
