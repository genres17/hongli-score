"""把打分结果导出为前端看板 JSON（近一年历史 + 因子明细）。"""
import json
from pathlib import Path
import pandas as pd

BASE = Path(__file__).resolve().parent
WEB = BASE.parent / "score-web" / "public" / "data"
WEB.mkdir(parents=True, exist_ok=True)

df = pd.read_csv(BASE / "score_daily.csv", parse_dates=["date"])
df = df.sort_values("date")
end = df["date"].max()
yr = df[df["date"] >= end - pd.DateOffset(years=1)].copy()

cols = ["date", "etf", "idx", "share", "score", "signal", "dev_idx", "below_days", "above_days",
        "share_pct", "price_pct", "sfm", "s_dev", "s_days", "s_share", "s_price", "s_sfm", "death_cross",
        "share_estimated", "share_date"]
yr["date"] = yr["date"].dt.strftime("%Y-%m-%d")
recs = yr[cols].to_dict(orient="records")
for r in recs:
    for k, v in r.items():
        if isinstance(v, float) and (pd.isna(v)):
            r[k] = None
    r["death_cross"] = bool(r["death_cross"])
    r["share_estimated"] = bool(r["share_estimated"])

latest = recs[-1]

# 日K线(OHLCV)供前端蜡烛图：ETF + 指数，保留完整历史供 MA250/周月线计算
def load_kline(name):
    fp = BASE / f"kline_{name}.csv"
    if not fp.exists():
        return []
    kd = pd.read_csv(fp, parse_dates=["date"]).sort_values("date")
    kd["date"] = kd["date"].dt.strftime("%Y-%m-%d")
    out = kd[["date", "open", "high", "low", "close", "volume"]].to_dict(orient="records")
    for r in out:
        for k, v in r.items():
            if isinstance(v, float) and pd.isna(v):
                r[k] = None
    return out

kline = {"etf": load_kline("510720"), "idx": load_kline("000151")}

payload = {
    "updated": str(end.date()),
    "latest": latest,
    "history": recs,
    "kline": kline,
    "weights": {"指数MA250偏离": 30, "跌破时长": 15, "份额分位": 20, "价格分位": 20, "主动资金动能": 15},
}
(WEB / "score.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
print("导出", len(recs), "条打分到", WEB / "score.json")
print("K线: ETF", len(kline["etf"]), "条, 指数", len(kline["idx"]), "条")
print("最新:", latest["date"], latest["score"], latest["signal"])
