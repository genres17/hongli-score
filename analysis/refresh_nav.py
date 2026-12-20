"""强制刷新基金累计净值缓存（含分红复权），供每日更新链路调用。
用法：python analysis/refresh_nav.py
"""
import etf_share_signal as m

m.FORCE_REFRESH_NAV = True
fund = m.load_nav()
print(f"净值缓存已刷新：{len(fund)} 行，最新 {fund['date'].max().date()}")
