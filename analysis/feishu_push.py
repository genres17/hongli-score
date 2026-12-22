"""上国红利打分看板 → 飞书每日推送。

流程：update.sh 跑完后启动本地静态站 → Playwright 截图 → 压缩 → 飞书 webhook 发送。

用法：
  1. 装浏览器内核（首次）: playwright install chromium
  2. pip install schedule pillow requests playwright
  3. python analysis/feishu_push.py           # 立即推送一次（手动）
  4. python analysis/feishu_push.py --daemon  # 后台守护：14:50 + 16:05 定时

Windows 任务计划程序也可以直接跑：
  bash e:/qmt测试/score-web/update.sh && python e:/qmt测试/analysis/feishu_push.py --once --no-update
"""
import argparse
import base64
import hashlib
import hmac
import io
import json
import os
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path

import requests


def _load_env():
    """读取仓库根目录 .env（KEY=VALUE），已存在的环境变量优先。"""
    env_file = Path(__file__).resolve().parent.parent / ".env"
    if not env_file.exists():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip())


_load_env()

# ============ 配置（真实值放 .env 或 GitHub Secrets，不入库）============
# Webhook（自定义机器人，发卡片消息）
FEISHU_WEBHOOK = os.environ.get("FEISHU_WEBHOOK", "")
FEISHU_SECRET = os.environ.get("FEISHU_SECRET", "")

# 自建应用（用于上传图片到飞书拿 image_key）
FEISHU_APP_ID = os.environ.get("FEISHU_APP_ID", "")
FEISHU_APP_SECRET = os.environ.get("FEISHU_APP_SECRET", "")
# 推送原因（由工作流注入，用于在卡片中说明本次为何推送）
PUSH_REASON = os.environ.get("PUSH_REASON", "")
ROOT = Path(__file__).resolve().parent.parent
SCORE_WEB = ROOT / "score-web"
OUT_DIR = ROOT / "analysis" / "_push_cache"
OUT_DIR.mkdir(exist_ok=True)
STATIC_PORT = 3100


def run_update(mode: str = "full"):
    """跑 update.sh 更新数据 + rebuild。mode: full=收盘后全量，fast=盘中快速（跳过净值刷新）。"""
    print(f"==> 跑 update.sh [{mode}]")
    subprocess.run(["bash", str(ROOT / "score-web" / "update.sh"), mode], check=True, cwd=str(ROOT))


def start_static():
    """在 score-web/out 目录启动本地静态站（用 Python http.server，进程由主脚本结束）。"""
    import threading
    import http.server
    os.chdir(str(SCORE_WEB / "out"))
    handler = http.server.SimpleHTTPRequestHandler
    server = http.server.HTTPServer(("127.0.0.1", STATIC_PORT), handler)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    print(f"==> 静态站启动 http://127.0.0.1:{STATIC_PORT}/")
    time.sleep(1)
    return server


def screenshot():
    """Playwright 全屏截图，保存为 _push_cache/score.png。没装 playwright 时跳过。"""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print("!! 未安装 playwright，跳过截图。pip install playwright && playwright install chromium")
        return None
    out_png = OUT_DIR / "score.png"
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            page.goto(f"http://127.0.0.1:{STATIC_PORT}/", wait_until="networkidle")
            page.wait_for_timeout(500)  # 等 SVG 渲染
            page.screenshot(path=str(out_png), full_page=True)
            browser.close()
        print(f"==> 截图 {out_png}  ({out_png.stat().st_size / 1024:.0f} KB)")
        return out_png
    except Exception as e:
        print(f"!! 截图失败: {e}")
        return None


def _feishu_token() -> str | None:
    """用 app_id/app_secret 换 tenant_access_token，失败返回 None。"""
    if not FEISHU_APP_ID or not FEISHU_APP_SECRET:
        print("!! FEISHU_APP_ID / FEISHU_APP_SECRET 未配置，跳过图片上传")
        return None
    try:
        r = requests.post(
            "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
            json={"app_id": FEISHU_APP_ID, "app_secret": FEISHU_APP_SECRET},
            timeout=10,
        )
        data = r.json()
        if data.get("code") == 0:
            return data["tenant_access_token"]
        print(f"!! 换 token 失败: {data}")
        return None
    except Exception as e:
        print(f"!! 换 token 异常: {e}")
        return None


def upload_feishu(png_path: Path) -> str | None:
    """用自建应用把图片传到飞书，返回 image_key（卡片里用 img_key 显示）。"""
    token = _feishu_token()
    if not token:
        return None
    # 转 JPEG 减小体积
    up_bytes = png_path.read_bytes()
    up_name = png_path.name
    up_content_type = "image/png"
    try:
        from PIL import Image
        jpg = png_path.with_suffix(".jpg")
        im = Image.open(png_path).convert("RGB")
        im.save(jpg, "JPEG", quality=85, optimize=True)
        up_bytes = jpg.read_bytes()
        up_name = "score.jpg"
        up_content_type = "image/jpeg"
        print(f"==> 图片已转 JPEG {len(up_bytes)//1024} KB")
    except Exception:
        pass
    try:
        r = requests.post(
            "https://open.feishu.cn/open-apis/im/v1/images",
            headers={"Authorization": f"Bearer {token}"},
            params={"image_type": "message"},
            data={"image_type": "message"},
            files={"image": (up_name, up_bytes, up_content_type)},
            timeout=30,
        )
        data = r.json()
        if data.get("code") == 0:
            key = data["data"]["image_key"]
            print(f"==> 图片上传成功 image_key={key}")
            return key
        print(f"!! 图片上传失败 code={data.get('code')} msg={data.get('msg')}")
        print(f"   完整: {data}")
        return None
    except Exception as e:
        print(f"!! 图片上传异常: {e}")
        return None


def _sign(payload: dict) -> dict:
    """飞书 webhook 签名：timestamp + sign。"""
    if not FEISHU_SECRET:
        return payload
    ts = str(int(time.time()))
    # 签名串 = timestamp + "\n" + secret
    string_to_sign = f"{ts}\n{FEISHU_SECRET}"
    h = hmac.new(string_to_sign.encode("utf-8"), digestmod=hashlib.sha256).digest()
    sign = base64.b64encode(h).decode("utf-8")
    payload = dict(payload)
    payload["timestamp"] = ts
    payload["sign"] = sign
    return payload


def feishu_send_text(text: str) -> None:
    """webhook 发送文本消息。"""
    if not FEISHU_WEBHOOK:
        print("!! FEISHU_WEBHOOK 未配置")
        return
    payload = _sign({"msg_type": "text", "content": {"text": text}})
    r = requests.post(FEISHU_WEBHOOK, json=payload, timeout=10)
    print(f"==> 飞书返回 {r.status_code}  {r.text[:200]}")


def feishu_send_card(latest, updated, img_key: str | None = None, reason: str = "") -> None:
    """卡片消息：触发原因 + 分数 + 信号 + 指标 + 截图（image_key）+ 看板链接。"""
    if not FEISHU_WEBHOOK:
        print("!! FEISHU_WEBHOOK 未配置")
        return
    score = latest["score"]
    sig = latest["signal"]
    dev = latest["dev_idx"] * 100
    below = latest["below_days"]
    above = latest.get("above_days", 0)
    days_tag = f"跌破年线 {below}天" if below > 0 else (f"站上年线 {above}天" if above > 0 else "年线持平")
    share = latest["share"]
    share_pct = latest["share_pct"] * 100
    share_date = latest.get("share_date") or ""
    # 份额状态标注：当日已公布 / 沿用上一交易日
    if latest.get("share_estimated"):
        share_tag = f"（{share_date}数据·当日未更新）" if share_date else "（当日未更新）"
    else:
        share_tag = f"（{share_date}）" if share_date else ""
    etf = latest["etf"]
    color = "green" if sig in ("强烈买入", "买入") else ("orange" if sig == "持有" else "red")
    text = (
        f"**综合分 {score:.1f}**  档位：{sig}\n"
        f"指数偏离MA250：{dev:+.2f}%\n"
        f"年线状态：{days_tag}\n"
        f"场内份额：{share:.1f}亿{share_tag}（分位 {share_pct:.0f}%）\n"
        f"ETF：{etf:.3f}"
    )
    elements = []
    if reason:
        elements.append({
            "tag": "note",
            "elements": [{"tag": "plain_text", "content": f"触发原因：{reason}"}],
        })
    elements.append({"tag": "div", "text": {"tag": "lark_md", "content": text}})
    if img_key:
        elements.append({"tag": "img", "img_key": img_key})
    elements.append({"tag": "action", "actions": [
        {"tag": "button", "text": {"tag": "plain_text", "content": "打开看板"}, "url": "https://genres17.github.io/hongli-score/", "type": "primary"},
    ]})
    payload = _sign({
        "msg_type": "interactive",
        "card": {
            "header": {"title": {"tag": "plain_text", "content": f"上国红利 · 投资打分  ·  {updated}"}, "template": color},
            "elements": elements,
        },
    })
    r = requests.post(FEISHU_WEBHOOK, json=payload, timeout=10)
    print(f"==> 飞书返回 {r.status_code}  {r.text[:200]}")


def load_latest():
    import json
    p = SCORE_WEB / "public" / "data" / "score.json"
    d = json.loads(p.read_text(encoding="utf-8"))
    return d["latest"], d["updated"]


def push_once(skip_update=False, mode="full"):
    if not skip_update:
        run_update(mode)
    server = start_static()
    try:
        img = screenshot()
        img_key = upload_feishu(img) if img else None
        latest, updated = load_latest()
        feishu_send_card(latest, updated, img_key=img_key, reason=PUSH_REASON)
        print(f"==> 推送完成，截图保留 {img}，image_key={img_key}")
    finally:
        server.shutdown()
        server.server_close()


def daemon(morning="14:50", closing="16:05"):
    """schedule 定时守护（Windows 任务计划程序也可以直接调用 push_once）。"""
    try:
        import schedule
    except ImportError:
        print("请先 pip install schedule，或改用 Windows 任务计划程序。")
        sys.exit(1)
    schedule.every().day.at(morning).do(push_once, skip_update=True)   # 盘中快照，不跑 update
    schedule.every().day.at(closing).do(push_once, skip_update=False)  # 收盘后跑 update + rebuild
    print(f"==> 守护模式已启动：{morning} (盘中) + {closing} (收盘后带 update)")
    while True:
        schedule.run_pending()
        time.sleep(30)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true", help="立即推送一次")
    ap.add_argument("--daemon", action="store_true", help="定时守护模式")
    ap.add_argument("--no-update", action="store_true", help="跳过 update.sh（盘中用）")
    ap.add_argument("--mode", default="full", choices=["full", "fast"], help="更新模式：full=收盘后全量，fast=盘中快速")
    args = ap.parse_args()
    if args.once:
        push_once(skip_update=args.no_update, mode=args.mode)
    elif args.daemon:
        daemon()
    else:
        ap.print_help()
