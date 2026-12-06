#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食Fit 菜品图片采集器（大众点评菜品榜 · 多城市放大）
================================================================
数据源：大众点评移动端菜品榜页面
  https://m.dianping.com/dishes/list/c<城市码>d<菜品码>?notitlebar=1
特点：
  - 页面按菜名聚合、无需登录，每页约 12-20 张该菜品真实照片
  - 图片直链 qcloud.dpfile.com，可下载 700x525 原图
  - 同一菜品码可跨城市复用，20 个城市合计可达 200-300 张/菜
菜品码表见 dianping_dish_ids.json（由 WebSearch 检索菜品榜 URL 得到）。

用法：
  python3 collect_dish_images_dianping.py --limit 3 --cities 6   # 试跑
  python3 collect_dish_images_dianping.py --per-dish 60 --cities 20  # 全量
说明：图片来自大众点评用户公开分享，版权归原作者，仅限本地研究/训练使用。
"""
import argparse, json, os, re, html, time, hashlib, io
from concurrent.futures import ThreadPoolExecutor, as_completed

from collect_dish_images import _get, download_ok, safe_name, ROOT, FOCUS_JSON, EN_JSON

UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari/604.1'
DISH_IDS = os.path.join(ROOT, 'dianping_dish_ids.json')
# 大众点评城市码（覆盖主要城市，榜单图片各异）
CITIES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12',
          '13', '14', '15', '17', '21', '25', '79', '258']
IMG_RE = re.compile(r'https?://qcloud\.dpfile\.com/[^\s"\'<>\\]+?\.jpg')


def fetch_city_images(dish_code, city):
    """抓取单个城市榜单页，返回该页 qcloud 图片直链集合。"""
    url = f'https://m.dianping.com/dishes/list/c{city}{dish_code}?notitlebar=1'
    raw = _get(url, {'User-Agent': UA_MOBILE}, timeout=12, retries=1)
    if not raw:
        return set()
    page = raw.decode('utf-8', 'ignore')
    # 验证页面确为该菜品榜（避免菜品码错配导致张冠李戴）
    title = re.findall(r'<title[^>]*>(.*?)</title>', page, re.S)
    if not title or '菜品榜' not in title[0] and '人气商户排行' not in title[0]:
        return set()
    urls = {html.unescape(u) for u in IMG_RE.findall(page)}
    return urls


def collect_dish_urls(dish_code, cities):
    """聚合多个城市的图片直链并去重。"""
    all_urls = set()
    with ThreadPoolExecutor(max_workers=6) as ex:
        futs = {ex.submit(fetch_city_images, dish_code, c): c for c in cities}
        for f in as_completed(futs):
            try:
                all_urls |= f.result()
            except Exception:
                pass
    return all_urls


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=0, help='只处理前N道有码的菜（0=全部）')
    ap.add_argument('--per-dish', type=int, default=60, help='每道菜最多下载张数')
    ap.add_argument('--cities', type=int, default=20, help='使用城市数（1-20）')
    ap.add_argument('--out-dir', default='', help='输出目录')
    ap.add_argument('--dish', default='', help='只处理指定菜名（逗号分隔）')
    args = ap.parse_args()

    codes = json.load(open(DISH_IDS, encoding='utf-8'))
    focus = json.load(open(FOCUS_JSON, encoding='utf-8'))
    en = json.load(open(EN_JSON, encoding='utf-8'))
    items = [(idx, name, codes[name]) for idx, name in
             sorted(focus.items(), key=lambda x: int(x[0]))
             if codes.get(name)]
    if args.dish:
        want = set(args.dish.split(','))
        items = [x for x in items if x[1] in want]
    if args.limit:
        items = items[:args.limit]
    cities = CITIES[:args.cities]

    out_root = args.out_dir or os.path.join(ROOT, 'dish-images-dianping')
    os.makedirs(out_root, exist_ok=True)
    manifest, total = [], 0
    for idx, name, code in items:
        folder = os.path.join(out_root, f'{int(idx):03d}_{safe_name(name)}')
        os.makedirs(folder, exist_ok=True)
        # 断点续传：已有图片则跳过下载
        existing = len([f for f in os.listdir(folder) if f.lower().endswith('.jpg')]) if os.path.isdir(folder) else 0
        urls = collect_dish_urls(code, cities)
        print(f'[{idx:>3}] {name:<8} {code}: {len(urls)} 张候选（{len(cities)}城市）', flush=True)
        got = 0
        for u in sorted(urls):
            if got + existing >= args.per_dish:
                break
            fp = os.path.join(folder, f'dp_{got:03d}_{hashlib.md5(u.encode()).hexdigest()[:8]}.jpg')
            if download_ok(u, fp):
                got += 1
                total += 1
        manifest.append({'idx': int(idx), 'name': name, 'code': code,
                         'dir': os.path.basename(folder), 'candidates': len(urls),
                         'downloaded': got, 'existing': existing})
        print(f'      → 本次新增 {got} 张（累计 {existing + got}）', flush=True)

    json.dump(manifest, open(os.path.join(out_root, 'manifest.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=2)
    ok = sum(1 for m in manifest if m['downloaded'] > 0 or m['existing'] > 0)
    print(f'\n完成：{ok}/{len(manifest)} 道菜有图，本次新增 {total} 张')
    print(f'输出：{out_root}')


if __name__ == '__main__':
    main()
