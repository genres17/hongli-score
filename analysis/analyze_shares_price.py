"""510720 日频份额与价格（000151 指数 / 510720 ETF）关系分析。

输入：analysis/shares_510720_daily.csv、price_510720.csv、price_000151.csv
输出：analysis/shares_price_510720.png 及控制台相关性结论。
"""
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.dates as mdates
import numpy as np
import pandas as pd
from scipy import stats

BASE = Path(__file__).resolve().parent
plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei", "SimSun"]
plt.rcParams["axes.unicode_minus"] = False


def load():
    sh = pd.read_csv(BASE / "shares_510720_daily.csv", parse_dates=["date"])
    etf = pd.read_csv(BASE / "price_510720.csv", parse_dates=["date"], names=["date", "etf_close"], header=0)
    idx = pd.read_csv(BASE / "price_000151.csv", parse_dates=["date"], names=["date", "idx_close"], header=0)
    df = sh.merge(etf, on="date", how="inner").merge(idx, on="date", how="inner").sort_values("date").reset_index(drop=True)
    return df


def analyze(df):
    df["share_yi"] = df["shares_yi"]
    df["share_chg"] = df["share_yi"].diff()                     # 绝对变动（亿份）
    df["share_ret"] = df["share_yi"].pct_change()               # 份额变动率
    df["etf_ret"] = df["etf_close"].pct_change()                 # ETF 日收益
    df["idx_ret"] = df["idx_close"].pct_change()                 # 指数日收益
    # 领先滞后：份额变动 vs 未来/过去收益
    df["idx_ret_next"] = df["idx_ret"].shift(-1)
    df["etf_ret_next"] = df["etf_ret"].shift(-1)
    df["share_ret_next"] = df["share_ret"].shift(-1)

    d = df.dropna(subset=["share_ret", "idx_ret", "etf_ret"])
    print("=" * 60)
    print(f"样本区间：{df['date'].min().date()} ~ {df['date'].max().date()}，共 {len(df)} 个交易日")
    print(f"份额：{df['share_yi'].iloc[0]:.2f} 亿份 → {df['share_yi'].iloc[-1]:.2f} 亿份 "
          f"({df['share_yi'].iloc[-1]/df['share_yi'].iloc[0]:.2f}×)")
    print(f"ETF价：{df['etf_close'].iloc[0]:.4f} → {df['etf_close'].iloc[-1]:.4f}；"
          f"指数：{df['idx_close'].iloc[0]:.1f} → {df['idx_close'].iloc[-1]:.1f}")

    def cor(a, b, label):
        a, b = d[a].dropna(), d[b].reindex(d[a].index)
        m = a.notna() & b.notna()
        if m.sum() < 3:
            return
        p = stats.pearsonr(a[m], b[m])
        s = stats.spearmanr(a[m], b[m])
        print(f"  {label:<38} Pearson={p.statistic:+.3f}(p={p.pvalue:.2g})  "
              f"Spearman={s.statistic:+.3f}(p={s.pvalue:.2g})  n={m.sum()}")

    print("\n【1】水平相关（份额 vs 价格，趋势项主导）")
    cor("share_yi", "idx_close", "份额 vs 指数收盘")
    cor("share_yi", "etf_close", "份额 vs ETF收盘")

    print("\n【2】变动相关（核心：申赎 vs 涨跌，去趋势）")
    cor("share_ret", "idx_ret", "份额变动率 vs 指数当日收益（同期）")
    cor("share_ret", "etf_ret", "份额变动率 vs ETF当日收益（同期）")

    print("\n【3】领先滞后（判断谁是先行指标）")
    cor("share_ret", "idx_ret_next", "份额变动率_t vs 指数收益_t+1（份额领先）")
    cor("idx_ret", "share_ret_next", "指数收益_t vs 份额变动率_t+1（份额滞后）")
    cor("share_ret", "etf_ret_next", "份额变动率_t vs ETF收益_t+1（份额领先）")
    cor("etf_ret", "share_ret_next", "ETF收益_t vs 份额变动率_t+1（份额滞后）")

    print("\n【4】分组：指数涨跌日的份额行为")
    up = d[d.idx_ret > 0.003]
    dn = d[d.idx_ret < -0.003]
    print(f"  指数涨>0.3% 共{len(up)}日：份额日均变动 {up.share_ret.mean()*100:+.3f}%，净申赎合计 {up.share_chg.sum():+.2f} 亿份")
    print(f"  指数跌<-0.3% 共{len(dn)}日：份额日均变动 {dn.share_ret.mean()*100:+.3f}%，净申赎合计 {dn.share_chg.sum():+.2f} 亿份")

    return df


def plot(df):
    d = df.dropna(subset=["share_ret", "idx_ret", "etf_ret"])
    fig, axes = plt.subplots(4, 1, figsize=(14, 16))
    fig.suptitle("510720（跟踪 000151 上国红利）份额-价格关系 · 日频", fontsize=16, fontweight="bold")

    # 1. 份额与指数双轴
    ax = axes[0]
    ax.plot(df.date, df.share_yi, color="#c0392b", lw=1.6, label="ETF份额(亿份,左)")
    ax.fill_between(df.date, df.share_yi, alpha=0.12, color="#c0392b")
    ax.set_ylabel("份额（亿份）", color="#c0392b")
    ax2 = ax.twinx()
    ax2.plot(df.date, df.idx_close, color="#2980b9", lw=1.3, alpha=0.85, label="000151指数(右)")
    ax2.set_ylabel("指数点位", color="#2980b9")
    ax.set_title("① 场内份额与指数走势")
    lines = ax.get_lines() + ax2.get_lines()
    ax.legend(lines, [l.get_label() for l in lines], loc="upper left")
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%Y-%m"))

    # 2. 份额变动率 vs 指数收益散点 + 回归
    ax = axes[1]
    x, y = d.idx_ret.values * 100, d.share_ret.values * 100
    ax.scatter(x, y, s=14, alpha=0.45, color="#16a085")
    if len(x) > 2:
        slope, intercept, r, _, _ = stats.linregress(x, y)
        xs = np.linspace(x.min(), x.max(), 100)
        ax.plot(xs, slope * xs + intercept, color="#e74c3c", lw=1.8,
                label=f"拟合斜率={slope:+.3f}, r={r:+.3f}")
        ax.legend()
    ax.axhline(0, color="gray", lw=0.6, ls="--")
    ax.axvline(0, color="gray", lw=0.6, ls="--")
    ax.set_xlabel("指数当日收益 (%)")
    ax.set_ylabel("ETF份额变动率 (%)")
    ax.set_title("② 份额变动率 vs 指数当日收益（同期）")

    # 3. 领先滞后相关系数
    ax = axes[2]
    pairs = [
        ("同期", d.idx_ret, d.share_ret),
        ("份额领先1日", d.idx_ret_next, d.share_ret),
        ("份额滞后1日", d.idx_ret, d.share_ret_next),
    ]
    labels, vals, ps = [], [], []
    for name, a, b in pairs:
        m = a.notna() & b.notna()
        r = stats.pearsonr(a[m], b[m])
        labels.append(name)
        vals.append(r.statistic)
        ps.append(r.pvalue)
    colors = ["#27ae60" if v > 0 else "#c0392b" for v in vals]
    bars = ax.bar(labels, vals, color=colors, alpha=0.85)
    for bar, v, p in zip(bars, vals, ps):
        ax.text(bar.get_x() + bar.get_width()/2, v, f"{v:+.3f}\n(p={p:.2g})",
                ha="center", va="bottom" if v >= 0 else "top", fontsize=9)
    ax.axhline(0, color="gray", lw=0.6)
    ax.set_ylabel("Pearson 相关系数")
    ax.set_title("③ 份额变动与指数收益的领先/滞后关系")

    # 4. 累计净申购 vs 价格
    ax = axes[3]
    cum = df.share_chg.fillna(0).cumsum()
    ax.plot(df.date, cum, color="#8e44ad", lw=1.6, label="累计净申赎(亿份,左)")
    ax.set_ylabel("累计净申赎（亿份）", color="#8e44ad")
    ax2 = ax.twinx()
    ax2.plot(df.date, df.etf_close, color="#2980b9", lw=1.2, alpha=0.8, label="ETF收盘价(右)")
    ax2.set_ylabel("ETF价格（元）", color="#2980b9")
    ax.set_title("④ 累计净申赎与ETF价格")
    lines = ax.get_lines() + ax2.get_lines()
    ax.legend(lines, [l.get_label() for l in lines], loc="upper left")
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%Y-%m"))

    plt.tight_layout(rect=[0, 0, 1, 0.97])
    out = BASE / "shares_price_510720.png"
    fig.savefig(out, dpi=150, bbox_inches="tight")
    print(f"\n图已保存：{out}")


if __name__ == "__main__":
    df = load()
    analyze(df)
    plot(df)
