"""从上交所官方接口拉取 510720 全量日频份额（按交易日逐日请求）。

端点与口径见 agent.md §3.3。输出 analysis/shares_510720_daily.csv。
"""
import csv
import time
from pathlib import Path

import requests

URL = "https://query.sse.com.cn/commonQuery.do"
HEADERS = {
    "Referer": "https://www.sse.com.cn/",
    "User-Agent": "Mozilla/5.0",
}
CODE = "510720"
BASE = Path(__file__).resolve().parent
PRICE = BASE / "price_510720.csv"
OUT = BASE / "shares_510720_daily.csv"


def fetch(day, session, retries=4):
    params = {
        "sqlId": "COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L",
        "STAT_DATE": day,
        "isPagination": "true",
        "pageHelp.pageSize": 10000,
        "pageHelp.pageNo": 1,
        "pageHelp.beginPage": 1,
        "pageHelp.cacheSize": 1,
        "pageHelp.endPage": 1,
    }
    for attempt in range(retries):
        try:
            r = session.get(URL, params=params, headers=HEADERS, timeout=25)
            r.raise_for_status()
            payload = r.json()
            rows = payload.get("result", [])
            for rec in rows:
                if rec.get("SEC_CODE") == CODE and rec.get("STAT_DATE") == day:
                    return float(rec["TOT_VOL"])
            return None  # 当日无该 ETF（如未上市）
        except Exception as e:
            if attempt == retries - 1:
                raise
            time.sleep(1.0 * (attempt + 1))
    return None


def main():
    days = []
    with PRICE.open(encoding="utf-8") as f:
        for row in csv.DictReader(f):
            days.append(row["date"])
    print(f"交易日清单：{len(days)} 天，{days[0]} ~ {days[-1]}", flush=True)

    session = requests.Session()
    result = []
    missing = []
    for i, day in enumerate(days, 1):
        try:
            vol = fetch(day, session)
        except Exception as e:
            print(f"[{i}/{len(days)}] {day} 失败：{e!r}", flush=True)
            missing.append(day)
            vol = None
        if vol is None:
            missing.append(day)
        result.append((day, vol))
        if i % 50 == 0 or i == len(days):
            print(f"[{i}/{len(days)}] 已完成", flush=True)
        time.sleep(0.12)

    with OUT.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["date", "shares_wan", "shares_yi"])
        for day, vol in result:
            w.writerow([day, "" if vol is None else f"{vol:.1f}",
                        "" if vol is None else f"{vol / 1e4:.6f}"])
    print(f"已写出 {OUT}，有值 {sum(1 for _, v in result if v is not None)} 条，缺失 {len(missing)} 条", flush=True)
    if missing:
        print("缺失日期：" + ",".join(missing[:30]), flush=True)


if __name__ == "__main__":
    main()
