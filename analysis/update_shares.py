"""增量更新 510720 ETF 份额（上交所官方接口，逐交易日补齐）。
数据源：query.sse.com.cn（份额专用源，agent.md 3.3），免费免 token。
用法：python analysis/update_shares.py
"""
from pathlib import Path
from datetime import date, timedelta
import time
import requests
import pandas as pd

BASE = Path(__file__).resolve().parent
CSV = BASE / "shares_510720_daily.csv"
ENDPOINT = "https://query.sse.com.cn/commonQuery.do"
HEADERS = {"Referer": "https://www.sse.com.cn/", "User-Agent": "Mozilla/5.0"}


def fetch_day(d: date):
    params = {
        "sqlId": "COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L",
        "STAT_DATE": d.isoformat(),
        "isPagination": "true",
        "pageHelp.pageSize": "10000",
        "pageHelp.pageNo": "1",
    }
    for _ in range(3):
        try:
            r = requests.get(ENDPOINT, params=params, headers=HEADERS, timeout=15)
            result = r.json().get("result") or []
            for row in result:
                # 上交所接口字段名为 SEC_CODE（早期误用 SECURITY_CODE 导致永远匹配不到）
                code = str(row.get("SEC_CODE") or row.get("SECURITY_CODE") or "")
                if code == "510720":
                    tot = row.get("TOT_VOL")
                    if tot not in (None, "", "-"):
                        wan = float(tot)
                        return wan, wan / 1e4
            return None
        except Exception:
            time.sleep(1)
    return None


def main():
    df = pd.read_csv(CSV, parse_dates=["date"])
    last = df["date"].max().date()
    today = date.today()
    # 回看 10 天重试：修复历史缺口（某天抓取失败但后续成功时，last+1 起点会永久漏掉失败日）
    cur = min(last + timedelta(days=1), today - timedelta(days=10))
    added = 0
    while cur <= today:
        # 只取工作日，接口会自然过滤非交易日（返回空）
        if cur.weekday() < 5:
            res = fetch_day(cur)
            if res:
                wan, yi = res
                df.loc[len(df)] = {"date": pd.Timestamp(cur), "shares_wan": wan, "shares_yi": yi}
                added += 1
                print(f"  {cur} 份额 {yi:.2f}亿")
            time.sleep(0.4)
        cur += timedelta(days=1)
    df = df.drop_duplicates("date", keep="last").sort_values("date")
    df.to_csv(CSV, index=False, encoding="utf-8")
    print(f"份额更新完成：新增 {added} 行，最新 {df['date'].max().date()}")


if __name__ == "__main__":
    main()
