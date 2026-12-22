"""510720 动态买入 + 择时卖出策略（主脚本，参数全部可调）。

策略逻辑：
1) 买入：指数000151 低于其 MA250 即进入买入状态，每个交易日都买入，
   直到现金投满 INIT_CAPITAL 或指数站回 MA250 上方为止。
   单日买入金额 = BUY_BASE × (1 + BUY_A×偏离度) × (1 + BUY_B×跌破天数)，
   上限 BUY_MAX。跌破越久、偏离越深，买得越多（金字塔式越跌越买）。
2) 卖出：份额历史分位 < SELL_SHARE_PCT 且 指数偏离MA250 > SELL_DEV，
   并且是上涨过程中的首次死叉（MA_SHORT 下穿 MA_LONG，金叉后第一次），
   满足条件则一笔清仓。
3) 口径：收益用基金累计净值（含分红复权）；价格图用 ETF 收盘价（不复权）。

约束处理：
- T+1 延迟：d 日收盘产生信号，d+1 日执行；份额用确认份额（T+1）。
- 复权净值缓存到 fund_ljjz_510720.csv，首次运行自动拉取，之后直接读缓存。

输出：analysis/etf_share_signal.png + 买卖明细 CSV。
"""
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.dates as mdates
import numpy as np
import pandas as pd

BASE = Path(__file__).resolve().parent
plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei", "SimSun"]
plt.rcParams["axes.unicode_minus"] = False

# ==================== 可调参数 ====================
# 资金
INIT_CAPITAL = 100000      # 初始资金（元），也是买入总额度上限

# 买入：指数低于MA250时持续买入，越跌越久/越深买越多
BUY_BASE = 2000            # 单日买入基础金额（元）
BUY_A = 60                 # 偏离度放大系数：金额×(1+A×|指数偏离MA250|)
BUY_B = 0.06               # 跌破天数放大系数：金额×(1+B×连续跌破天数)
BUY_MAX = 20000            # 单日买入金额上限（元）
MA250_WIN = 250            # 均线窗口（日）：买入判断用指数MA250，绘图用ETF MA250

# 卖出：份额低位 + 指数高位 + 上涨首次死叉，全清
SELL_SHARE_PCT = 0.30      # 卖出：份额历史分位上限（份额已明显流出）
SELL_DEV = 0.05            # 卖出：指数偏离MA250下限（相对高位）
MA_SHORT = 5               # 死叉短均线窗口（日）
MA_LONG = 10               # 死叉长均线窗口（日）

# 因子/分位（卖出份额分位用）
PCT_WIN = 120              # 份额分位回看窗口（日）

# 统计口径
YEARS = 1                  # 回测统计区间（近N年）

# 份额硬门槛（与打分引擎 26 亿买入线一致）：
# >0 时，前一交易日确认份额 < 该值则禁止买入；0 = 不启用（基线）
# 用环境变量覆盖：SHARE_FLOOR=26 python etf_share_signal.py
import os as _os
SHARE_FLOOR = float(_os.environ.get("SHARE_FLOOR", "0"))

# 净值缓存刷新开关
FORCE_REFRESH_NAV = False  # True=强制重新拉取累计净值；False=优先读本地缓存
# ==================================================

NAV_CACHE = BASE / "fund_ljjz_510720.csv"


def load():
    """加载份额、ETF价格、指数价格并对齐。

    份额是 T+1 公布（d 日份额通常要 d+1 收盘后才出），
    价格/指数收盘即可获取。所以以价格/指数日期为主表（left join），
    shares 缺失时用前值填充（ffill），并标记 share_estimated=True。
    """
    sh = pd.read_csv(BASE / "shares_510720_daily.csv", parse_dates=["date"])
    etf = pd.read_csv(BASE / "price_510720.csv", parse_dates=["date"])
    idx = pd.read_csv(BASE / "price_000151.csv", parse_dates=["date"])
    # 以价格/指数为全集（inner），再 left join shares（份额 T+1 公布）
    pi = etf.merge(idx, on="date", how="inner").sort_values("date").reset_index(drop=True)
    df = pi.merge(sh, on="date", how="left").sort_values("date").reset_index(drop=True)
    # 标记：份额数据缺失（left join 后 NaN）
    df["share_estimated"] = df["shares_yi"].isna()
    # 记录份额的真实来源日期：缺份额日用上一交易日日期，供前端标注"份额截至 X"
    df["share_date"] = df["date"].where(df["shares_yi"].notna()).ffill()
    # 份额缺失时用前值填充（最近已知份额）
    df["shares_yi"] = df["shares_yi"].ffill()
    df["shares_wan"] = df["shares_wan"].ffill()
    return df.rename(columns={"shares_yi": "share", "close_x": "etf", "close_y": "idx"})


def build(df):
    """计算份额分位（T+1确认）、指数偏离、死叉/首次死叉信号。"""
    # 份额 T+1 确认：d 日只用 d-1 确认份额，避免前视
    df["share_conf"] = df["share"].shift(1)
    df["share_pct"] = df["share_conf"].rolling(PCT_WIN, min_periods=60).rank(pct=True)

    # 指数相对 MA250 偏离（买入/卖出判断口径）
    df["ma250_idx"] = df["idx"].rolling(MA250_WIN).mean()
    df["dev_idx"] = df["idx"] / df["ma250_idx"] - 1
    # ETF 自身 MA250（仅绘图参考，同量级）
    df["ma250_etf"] = df["etf"].rolling(MA250_WIN).mean()

    # 死叉 / 金叉（指数 MA5/MA10 为主口径，ETF cross 但指数未 cross 时需 gap 至少减半收缩才确认）
    df["idx_ma_short"] = df["idx"].rolling(MA_SHORT).mean()
    df["idx_ma_long"] = df["idx"].rolling(MA_LONG).mean()
    df["etf_ma_short"] = df["etf"].rolling(MA_SHORT).mean()
    df["etf_ma_long"] = df["etf"].rolling(MA_LONG).mean()
    idx_cross = (df["idx_ma_short"] < df["idx_ma_long"]) & (df["idx_ma_short"].shift(1) >= df["idx_ma_long"].shift(1))
    etf_cross = (df["etf_ma_short"] < df["etf_ma_long"]) & (df["etf_ma_short"].shift(1) >= df["etf_ma_long"].shift(1))
    golden = (df["idx_ma_short"] > df["idx_ma_long"]) & (df["idx_ma_short"].shift(1) <= df["idx_ma_long"].shift(1))
    # 指数 gap 收缩比
    idx_gap = df["idx_ma_short"] - df["idx_ma_long"]
    idx_gap_prev = idx_gap.shift(1)
    shrink_pct = np.where(idx_gap_prev != 0, (idx_gap_prev.abs() - idx_gap.abs()) / idx_gap_prev.abs(), 0.0)
    etf_early = etf_cross & (~idx_cross) & (shrink_pct >= 0.5)
    cross = idx_cross | etf_early
    df["cross"] = cross.fillna(False)

    # 首次死叉：每次金叉后重置，一波上涨中只有第一次死叉可触发卖出
    n = len(df)
    first = []
    seen = False
    for t in range(n):
        if bool(golden.iloc[t]):
            seen = False
        ok = bool(cross.iloc[t]) and not seen
        first.append(ok)
        if ok:
            seen = True
    df["first_cross"] = first
    return df


def load_nav():
    """读取累计净值（含分红复权）。优先读缓存，缺失或强制刷新时从东财拉取。"""
    import time
    import requests

    if NAV_CACHE.exists() and not FORCE_REFRESH_NAV:
        fund = pd.read_csv(NAV_CACHE, parse_dates=["date"])
        return fund

    headers = {"Referer": "https://fund.eastmoney.com/", "User-Agent": "Mozilla/5.0"}
    url = "https://api.fund.eastmoney.com/f10/lsjz"
    rows = []
    time.sleep(6)
    for page in range(1, 15):
        got = False
        for _ in range(3):
            try:
                r = requests.get(url, params={
                    "fundCode": "510720", "pageIndex": page, "pageSize": 20,
                    "_": int(time.time() * 1000),
                }, headers=headers, timeout=15)
                dat = r.json().get("Data")
                lst = (dat.get("LSJZList") if isinstance(dat, dict) else None) or []
                if lst:
                    rows += lst
                    got = True
                    break
            except Exception:
                pass
            time.sleep(2)
        time.sleep(1.2)

    fund = pd.DataFrame([x for x in rows if x.get("FSRQ")])
    fund["date"] = pd.to_datetime(fund["FSRQ"])
    fund["ljjz"] = pd.to_numeric(fund["LJJZ"], errors="coerce")
    fund = fund.dropna(subset=["ljjz"]).drop_duplicates("date").sort_values("date")
    fund["ret_adj"] = fund["ljjz"].pct_change()
    fund[["date", "ljjz", "ret_adj"]].to_csv(NAV_CACHE, index=False, encoding="utf-8")
    return fund[["date", "ljjz", "ret_adj"]]


def run_strategy(df):
    """动态买入 + S5 卖出状态机，返回含净值/持仓/买卖明细的 DataFrame。"""
    fund = load_nav()
    df = df.merge(fund[["date", "ljjz", "ret_adj"]], on="date", how="left")
    df["ret_adj"] = df["ret_adj"].fillna(0.0)
    df["ljjz"] = df["ljjz"].ffill().bfill()

    n = len(df)
    dev_arr = df["dev_idx"].values
    sp_arr = df["share_pct"].values
    cr_arr = df["cross"].values
    fc_arr = df["first_cross"].values
    sc_arr = df["share_conf"].values
    px_nav = df["ljjz"].values

    money = float(INIT_CAPITAL)
    pos = 0.0
    days_below = 0
    nav = np.zeros(n)
    hold_val = np.zeros(n)
    cash = np.zeros(n)
    action = [""] * n          # "买入"/"卖出"
    buy_amt = np.zeros(n)

    for t in range(n):
        px = px_nav[t]
        if t >= 1:
            p = t - 1  # 用前一交易日信号，今日执行（T+1）
            dev = dev_arr[p]
            dev = dev if not np.isnan(dev) else 0.0
            # 连续跌破 MA250 天数
            if dev < 0:
                days_below += 1
            else:
                days_below = 0

            # 卖出：份额低位 + 指数高位 + 上涨首次死叉，一笔清仓
            sp = sp_arr[p]
            sp = sp if not np.isnan(sp) else 1.0
            if bool(cr_arr[p]) and pos > 0 and bool(fc_arr[p]) and sp < SELL_SHARE_PCT and dev > SELL_DEV:
                money += pos * px
                pos = 0.0
                action[t] = "卖出"

            # 买入：指数低于 MA250 且仍有现金，每天买（卖出后若仍在均线下方也会重启买入）
            # 份额硬门槛：前一交易日确认份额达标才允许买入（同打分引擎 26 亿线）
            if dev < 0 and money > 0:
                sc = sc_arr[p]
                share_ok = SHARE_FLOOR <= 0 or (not np.isnan(sc) and sc >= SHARE_FLOOR)
                if share_ok:
                    amt = BUY_BASE * (1 + BUY_A * abs(dev)) * (1 + BUY_B * days_below)
                    amt = min(amt, BUY_MAX, money)
                    if amt > 0:
                        pos += amt / px
                        money -= amt
                        action[t] = "买入" if not action[t] else action[t] + "+买入"
                        buy_amt[t] = amt

        hold_val[t] = pos * px
        cash[t] = money
        nav[t] = money + hold_val[t]

    df["nav"] = nav
    df["hold_val"] = hold_val
    df["cash"] = cash
    df["action"] = action
    df["buy_amt"] = buy_amt
    df["bh_nav"] = (1 + df["ret_adj"]).cumprod() * INIT_CAPITAL
    return df


def report(df):
    """输出近 YEARS 年回测统计与买卖明细。"""
    end = df["date"].max()
    start = end - pd.DateOffset(years=YEARS)
    yr = df[df["date"] >= start].copy()

    seg = yr["nav"].values
    rets = seg[-1] / seg[0] - 1
    dd = seg / np.maximum.accumulate(seg) - 1
    mdd = dd.min()
    bh = yr["bh_nav"].values
    bh_ret = bh[-1] / bh[0] - 1
    bh_dd = (bh / np.maximum.accumulate(bh) - 1).min()

    buys = yr[yr["action"].str.contains("买入", na=False)]
    sells = yr[yr["action"].str.contains("卖出", na=False)]

    print("=" * 64)
    floor_txt = f"，份额门槛 {SHARE_FLOOR:g}亿份" if SHARE_FLOOR > 0 else "（无份额门槛）"
    print(f"回测区间：{yr['date'].min().date()} ~ {yr['date'].max().date()}（近{YEARS}年，复权含分红{floor_txt}）")
    print(f"策略：期末 {seg[-1]:,.0f} 元，收益 {rets*100:+.2f}%，最大回撤 {mdd*100:.2f}%")
    print(f"持有：期末 {bh[-1]:,.0f} 元，收益 {bh_ret*100:+.2f}%，最大回撤 {bh_dd*100:.2f}%")
    print(f"超额：{(rets-bh_ret)*100:+.2f}%，收益/回撤比 {rets/abs(mdd):.2f}")
    print(f"买入 {len(buys)} 日（累计投入 {buys['buy_amt'].sum():,.0f} 元），"
          f"卖出 {len(sells)} 日，期末持仓 {yr['hold_val'].iloc[-1]:,.0f} 元")
    print("\n卖出明细：")
    for _, r in sells.iterrows():
        print(f"  {r['date'].date()}  份额分位={r['share_pct']:.2f}  "
              f"指数偏离MA250={r['dev_idx']*100:+.1f}%  ETF={r['etf']:.3f}")

    detail = yr[yr["action"] != ""][["date", "action", "etf", "share_pct", "dev_idx", "buy_amt", "nav"]]
    detail.to_csv(BASE / "etf_trade_detail.csv", index=False, encoding="utf-8")
    return yr


def plot(df):
    """价格曲线标注买卖点 + 净值对比 + 回撤，三面板。"""
    end = df["date"].max()
    start = end - pd.DateOffset(years=YEARS)
    yr = df[df["date"] >= start].copy()
    x = yr["date"]

    seg = yr["nav"].values
    rets = seg[-1] / seg[0] - 1
    dd = seg / np.maximum.accumulate(seg) - 1
    mdd = dd.min()
    bh = yr["bh_nav"].values

    buy_mask = yr["action"].str.contains("买入", na=False)
    sell_mask = yr["action"].str.contains("卖出", na=False)

    fig, ax = plt.subplots(3, 1, figsize=(14, 10), sharex=True,
                           gridspec_kw={"height_ratios": [2.4, 1.5, 1.1]})
    fig.suptitle(f"510720 动态买入（越跌越买）+ 择时卖出策略\n"
                 f"收益 {rets*100:+.2f}%   最大回撤 {mdd*100:.2f}%   "
                 f"买{buy_mask.sum()}日/卖{sell_mask.sum()}日", fontsize=13, fontweight="bold")

    # ① 价格 + 买卖点
    a = ax[0]
    a.plot(x, yr["etf"], color="#2c3e50", lw=1.3, label="ETF收盘价(不复权)")
    a.plot(x, yr["ma250_etf"], color="#7f8c8d", ls="--", lw=1.0, label="ETF的MA250(参考)")
    if buy_mask.any():
        a.scatter(x[buy_mask], yr["etf"][buy_mask], marker="^", c="#27ae60", s=45,
                  zorder=5, label=f"买点({buy_mask.sum()})")
    if sell_mask.any():
        a.scatter(x[sell_mask], yr["etf"][sell_mask], marker="v", c="#e74c3c", s=70,
                  zorder=6, label=f"卖点({sell_mask.sum()})")
        for d, price in zip(x[sell_mask], yr["etf"][sell_mask]):
            a.annotate(str(d.date()), xy=(d, price), xytext=(0, 8),
                       textcoords="offset points", ha="center", fontsize=7, color="#c0392b")
    a.set_ylabel("价格（元）")
    a.legend(loc="upper left", ncol=4, fontsize=8)
    a.grid(alpha=.2)
    a.set_title("① 价格曲线与买卖点（绿▲买入 / 红▼卖出）")

    # ② 净值
    a = ax[1]
    a.plot(x, seg, color="#8e44ad", lw=1.6, label=f"策略 {rets*100:+.2f}%")
    a.plot(x, bh, color="#95a5a6", lw=1.2, label="买入持有")
    a.axhline(INIT_CAPITAL, color="#bdc3c7", ls=":", lw=1)
    a.set_ylabel("账户（元）")
    a.legend(loc="upper left", fontsize=8)
    a.grid(alpha=.2)
    a.set_title("② 策略净值 vs 买入持有")

    # ③ 回撤
    a = ax[2]
    a.fill_between(x, dd * 100, 0, color="#8e44ad", alpha=.3)
    a.plot(x, dd * 100, color="#8e44ad", lw=1)
    a.set_ylabel("回撤（%）")
    a.grid(alpha=.2)
    a.set_title(f"③ 回撤区间（最大 {mdd*100:.2f}%）")
    a.xaxis.set_major_formatter(mdates.DateFormatter("%Y-%m"))

    plt.tight_layout(rect=[0, 0, 1, 0.94])
    out = BASE / "etf_share_signal.png"
    fig.savefig(out, dpi=140, bbox_inches="tight")
    print(f"\n图已保存：{out}")


if __name__ == "__main__":
    df = build(load())
    df = run_strategy(df)
    yr = report(df)
    plot(df)
    yr.to_csv(BASE / "etf_share_signal_detail.csv", index=False, encoding="utf-8")
