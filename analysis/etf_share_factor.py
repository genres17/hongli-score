"""基于 510720 日频份额构造并检验候选因子。

思路：份额变动与当日收益强负相关(-0.72)，但份额本身不领先收益。
因此检验核心是——把「价格同步的份额变动」剥离后，残差（异常申赎）是否含预测信息。
输出各因子的 IC/RankIC（对未来 1/5/10/20 日收益），以及最优因子分组回测。
"""
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats

BASE = Path(__file__).resolve().parent
pd.set_option("display.width", 160)


def load():
    sh = pd.read_csv(BASE / "shares_510720_daily.csv", parse_dates=["date"])
    etf = pd.read_csv(BASE / "price_510720.csv", parse_dates=["date"])
    idx = pd.read_csv(BASE / "price_000151.csv", parse_dates=["date"])
    df = (sh.merge(etf, on="date", how="inner").merge(idx, on="date", how="inner")
            .sort_values("date").reset_index(drop=True))
    df = df.rename(columns={"shares_yi": "share", "close_x": "etf", "close_y": "idx"})
    return df


def build(df):
    df["share_ret"] = df["share"].pct_change()
    df["etf_ret"] = df["etf"].pct_change()
    df["idx_ret"] = df["idx"].pct_change()

    # 现金流的绝对强度：净申购额（亿份 × 价格 ≈ 资金量代理）
    df["flow"] = df["share"].diff() * df["etf"]

    # 因子1：原始份额变动率（逆向符号取反，令"资金流入=高值"）
    df["F1_raw"] = -df["share_ret"]

    # 因子2：5日平滑份额变动率（降低噪声）
    df["F2_ma5"] = -df["share_ret"].rolling(5).mean()

    # 因子3：异常份额流 = 剥离"由当日价格解释的份额变动"后的残差
    #   先用 expanding 窗口估计 share_ret ~ idx_ret 的 beta（避免前视）
    cov = df["share_ret"].expanding(min_periods=60).cov(df["idx_ret"])
    var = df["idx_ret"].expanding(min_periods=60).var()
    df["beta"] = cov / var
    df["resid"] = df["share_ret"] - df["beta"] * df["idx_ret"]
    df["F3_resid"] = -df["resid"]          # 异常净流入为正

    # 因子4：20日累计净申购额（资金持续流入=高值，与F5同向）
    df["F4_flow20"] = df["flow"].rolling(20).sum()

    # 因子5：份额水平的历史分位（拥挤度，高位=资金已大量涌入）
    df["F5_crowd"] = df["share"].rolling(60).rank(pct=True)

    # 未来收益（用于检验，不进因子）
    for k in (1, 5, 10, 20):
        df[f"fwd{k}"] = df["etf"].shift(-k) / df["etf"] - 1
    return df


def ic_table(df):
    factors = ["F1_raw", "F2_ma5", "F3_resid", "F4_flow20", "F5_crowd"]
    fwd = ["fwd1", "fwd5", "fwd10", "fwd20"]
    print("=" * 78)
    print("IC 检验（因子 vs 未来收益；Pearson / [RankIC]）—— 样本 2024-05~2026-12")
    print("=" * 78)
    header = f"{'因子':<12}" + "".join(f"{h:>21}" for h in fwd)
    print(header)
    for f in factors:
        cells = []
        for k in fwd:
            m = df[f].notna() & df[k].notna()
            if m.sum() < 30:
                cells.append(f"{'n/a':>21}")
                continue
            p = stats.pearsonr(df.loc[m, f], df.loc[m, k])
            s = stats.spearmanr(df.loc[m, f], df.loc[m, k])
            star = "*" if p.pvalue < 0.05 else " "
            cells.append(f"{p.statistic:+.3f}[{s.statistic:+.3f}]{star}".rjust(21))
        print(f"{f:<12}" + "".join(cells))
    print("\n注：* 表示 Pearson p<0.05；RankIC 用 Spearman。方向：F1/F2/F3 为『份额流出=高值』，")
    print("    F4/F5 为『资金流入/份额高位=高值』。核心看 F4/F5：IC为正=资金持续流入后未来收益更高。")


def group_backtest(df, factor="F3_resid", k="fwd5", n=5):
    d = df[[factor, k, "date", "etf"]].dropna().copy()
    d["grp"] = pd.qcut(d[factor], n, labels=False, duplicates="drop")
    print("\n" + "=" * 60)
    print(f"分组回测：因子 {factor} → 未来 {k[3:]} 日收益，分 {n} 组（组0=因子值最低）")
    print("=" * 60)
    rows = []
    for g, sub in d.groupby("grp"):
        rows.append([f"组{g}", len(sub), sub[k].mean() * 100,
                     sub[k].median() * 100, (sub[k] > 0).mean() * 100])
    res = pd.DataFrame(rows, columns=["组", "样本数", "平均收益%", "中位收益%", "胜率%"])
    print(res.to_string(index=False))
    spread = res.iloc[-1]["平均收益%"] - res.iloc[0]["平均收益%"]
    print(f"\n多空价差（组{n-1} - 组0）：{spread:+.3f}%（{k[3:]}日）")


def stability(df, factor="F4_flow20", k="fwd20"):
    """分两半样本检验 IC 稳定性，避免单一样本过拟合。"""
    d = df[[factor, k]].dropna().copy()
    mid = len(d) // 2
    print("\n" + "=" * 60)
    print(f"稳定性检验：{factor} vs {k}，前半 / 后半样本 IC")
    print("=" * 60)
    for name, sub in [("前半段", d.iloc[:mid]), ("后半段", d.iloc[mid:])]:
        p = stats.pearsonr(sub[factor], sub[k])
        s = stats.spearmanr(sub[factor], sub[k])
        print(f"  {name} (n={len(sub)}): Pearson={p.statistic:+.3f}(p={p.pvalue:.2g})  "
              f"Spearman={s.statistic:+.3f}(p={s.pvalue:.2g})")


if __name__ == "__main__":
    df = build(load())
    ic_table(df)
    group_backtest(df, "F4_flow20", "fwd20")
    group_backtest(df, "F5_crowd", "fwd20")
    stability(df, "F4_flow20", "fwd20")
    stability(df, "F5_crowd", "fwd20")
