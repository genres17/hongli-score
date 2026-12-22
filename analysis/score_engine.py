"""上国红利投资打分（100分制）计算脚本。

分数越高越适合买入，分数越低越适合高抛。
基于 510720 最新策略的因子体系：指数MA250偏离、跌破时长、份额分位、
价格分位、SFM主动资金动能、死叉状态。

输出：analysis/score_daily.csv，供前端看板读取。
"""
import sys
import os
from pathlib import Path
import numpy as np, pandas as pd

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
import etf_share_signal as m

df = m.build(m.load())

# ---------- 打分因子 ----------
# 1. 指数相对MA250偏离度（越低越买）：dev<0 给高分
df["dev_idx"] = df["idx"] / df["idx"].rolling(250).mean() - 1
# 2. 连续跌破MA250天数（站上年线时清零重新计数）+ 对称的"连续站上年线天数"
#    按 dev_idx 正负方向切换分段，段内从 1 开始计数
_neg = df["dev_idx"] < 0
_seg = (_neg != _neg.shift()).cumsum()   # 每次方向切换开启新段
df["below_days"] = np.where(_neg, df.groupby(_seg).cumcount() + 1, 0)
df["above_days"] = np.where(~_neg, df.groupby(_seg).cumcount() + 1, 0)
# 3. 份额历史分位（份额越高越买）
df["share_pct"] = df["share_conf"].rolling(120, min_periods=60).rank(pct=True)
# 4. 价格历史分位（价格越低越买）
df["price_pct"] = df["etf"].rolling(120, min_periods=60).rank(pct=True)
# 5. 主动资金动能 z-score
df["sfm"] = ((df["share"] - df["share"].rolling(60).mean()) / df["share"].rolling(60).std()).fillna(0)
# 6. 死叉状态（指数 MA5/MA10 为主口径，ETF cross 但指数未 cross 时需 gap 至少减半收缩才确认）
df["idx_ma5"] = df["idx"].rolling(5).mean()
df["idx_ma10"] = df["idx"].rolling(10).mean()
df["etf_ma5"] = df["etf"].rolling(5).mean()
df["etf_ma10"] = df["etf"].rolling(10).mean()
idx_cross = ((df["idx_ma5"] < df["idx_ma10"]) & (df["idx_ma5"].shift(1) >= df["idx_ma10"].shift(1))).fillna(False)
etf_cross = ((df["etf_ma5"] < df["etf_ma10"]) & (df["etf_ma5"].shift(1) >= df["etf_ma10"].shift(1))).fillna(False)
# 指数 gap 收缩比：(|gap_prev| - |gap_today|) / |gap_prev|
idx_gap = df["idx_ma5"] - df["idx_ma10"]
idx_gap_prev = idx_gap.shift(1)
shrink_pct = np.where(idx_gap_prev != 0, (idx_gap_prev.abs() - idx_gap.abs()) / idx_gap_prev.abs(), 0.0)
# ETF 提前触发需指数 gap 至少减半收缩（0.5）
etf_early = etf_cross & (~idx_cross) & (shrink_pct >= 0.5)
df["death_cross"] = idx_cross | etf_early

# ---------- 100分打分 ----------
# 各维度0-100标准化后按权重合成，权重合计100
W = {"dev": 30, "days": 15, "share": 20, "price": 20, "sfm": 15}  # 合计100

# 份额绝对量门槛：低于该值视为份额未有效流入，压制买入信号（避免高位假买入）
SHARE_FLOOR = 26.0           # 标准买入线：26亿份
SHARE_MODE = os.getenv("SHARE_MODE", "hard")  # hard=份额因子归零且总分封顶57；soft=按份额/门槛打折

def clip01(x): return np.clip(x, 0, 1)

# 1) 偏离度得分：dev 从 +10%(0分) 到 -10%(满分) 线性映射
df["s_dev"] = clip01((0.10 - df["dev_idx"]) / 0.20) * 100
# 2) 跌破天数得分：0天=50分，60天=100分；站上均线=0分
df["s_days"] = np.where(df["dev_idx"] < 0,
                        clip01(df["below_days"] / 60) * 50 + 50, 0)
# 3) 份额分位得分：直接用分位；再叠加份额绝对量门槛（T+1确认份额，避免前视）
df["s_share"] = df["share_pct"] * 100
low_share = df["share_conf"] < SHARE_FLOOR
if SHARE_MODE == "soft":
    # 软惩罚：按 share/门槛 比例打折份额因子，份额越低折扣越大
    factor = (df["share_conf"] / SHARE_FLOOR).clip(upper=1)
    df["s_share"] = df["s_share"] * factor
else:
    # 硬门槛：份额未达标则份额因子归零
    df.loc[low_share, "s_share"] = 0.0
# 4) 价格分位得分：反向（价格越低分越高）
df["s_price"] = (1 - df["price_pct"]) * 100
# 5) SFM动能得分：z从-2到+2映射到0-100
df["s_sfm"] = clip01((df["sfm"] + 2) / 4) * 100

df["score"] = (W["dev"]*df["s_dev"] + W["days"]*df["s_days"] + W["share"]*df["s_share"]
               + W["price"]*df["s_price"] + W["sfm"]*df["s_sfm"]) / 100

# 硬门槛追加：份额未达标时，即使其他因子偏高也不得进入买入区（买入线58），总分封顶57
if SHARE_MODE == "hard":
    df.loc[low_share, "score"] = df.loc[low_share, "score"].clip(upper=57)

# 卖出信号：份额低位 + 指数高位 + 死叉 → 强制压低总分
sell_cond = (df["share_pct"] < 0.30) & (df["dev_idx"] > 0.05) & df["death_cross"]
df.loc[sell_cond, "score"] = df.loc[sell_cond, "score"] * 0.5

# 信号分级
def grade(s):
    if s >= 70: return "强烈买入"
    if s >= 60: return "买入"
    if s >= 45: return "持有"
    if s >= 35: return "减仓"
    return "高抛"
df["signal"] = df["score"].apply(grade)

out = df[["date", "etf", "idx", "share", "dev_idx", "below_days", "above_days", "share_pct", "price_pct",
          "sfm", "s_dev", "s_days", "s_share", "s_price", "s_sfm", "score", "signal", "death_cross",
          "share_estimated", "share_date"]].copy()
out["share_estimated"] = out["share_estimated"].astype(bool)
out["share_date"] = out["share_date"].dt.strftime("%Y-%m-%d")
out.to_csv(BASE / "score_daily.csv", index=False, encoding="utf-8")

print(f"打分统计（全样本）[份额门槛 {SHARE_FLOOR}亿 / {SHARE_MODE}]:")
print(df["score"].describe().round(1))
print("\n信号分布:")
print(df["signal"].value_counts())
print("\n近一年打分:")
yr = df[df["date"] >= df["date"].max() - pd.DateOffset(years=1)]
print(yr["score"].describe().round(1))
print(yr["signal"].value_counts())
print("\n最新一日:", df.iloc[-1][["date", "score", "signal", "dev_idx", "share_pct", "price_pct", "sfm"]].to_dict())
