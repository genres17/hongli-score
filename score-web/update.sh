#!/usr/bin/env bash
# 上国红利打分 · 数据更新（一条命令：抓份额/价格 → 算分 → 导出前端JSON → 重建静态站）
# 用法：在项目根目录运行
#   bash score-web/update.sh        全量（收盘后跑，含净值刷新）
#   bash score-web/update.sh fast   盘中快速（9:00 / 14:50 跑，跳过净值刷新）
set -e
MODE="${1:-full}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> [1/4] 更新 ETF 份额（上交所官方接口）"
python "$ROOT/analysis/update_shares.py"

echo "==> [2/4] 更新 ETF/指数价格（cn-market-data）"
node "$ROOT/score-web/update_prices.mjs"

echo "==> [3/4] 计算打分 + 导出前端 JSON"
if [ "$MODE" != "fast" ]; then
  python "$ROOT/analysis/refresh_nav.py"   # 净值仅晚间公布，盘中 fast 模式跳过
fi
python "$ROOT/analysis/score_engine.py"
python "$ROOT/analysis/export_score_json.py"

echo "==> [4/4] 重新构建静态站点到 score-web/out"
cd "$ROOT/score-web" && npm run build >/dev/null 2>&1
echo "完成。数据截至 $(python -c "import json;print(json.load(open('public/data/score.json',encoding='utf-8'))['updated'])")"
echo "本地预览：cd score-web && npx serve out -l 3100"
