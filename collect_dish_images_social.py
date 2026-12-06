#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食Fit 菜品图片采集器（小红书 / 下厨房 平台定向）
用途：从小红书、下厨房的公开索引图补充训练样本。

原理：这两个平台直连有反爬（下厨房滑动验证/418，小红书需扫码登录），
      因此通过必应的 site: 限定检索其公开索引图（缩略图 turl 来自 mm.bing.net，
      内容源自这两个平台的菜谱页），并用标题平台标识 + 菜名相关性双重过滤。

用法：
  python3 collect_dish_images_social.py --limit 3 --per-dish 8    # 试跑
  python3 collect_dish_images_social.py --per-dish 8              # 全量
  python3 collect_dish_images_social.py --site xiaohongshu --limit 3
"""
import argparse, json, os, re, sys, time, hashlib, urllib.parse

# 复用已验证的下载/搜索基础设施
from collect_dish_images import (
    bing_search, download_ok, safe_name, ROOT, FOCUS_JSON, EN_JSON,
)

# 平台判定：标题或来源域名含这些标识
PLATFORM_HINT = {
    'xiaohongshu': re.compile(r'小红书|xiaohongshu|红书|xhs', re.I),
    'xiachufang': re.compile(r'下厨房|xiachufang|chuimg', re.I),
}
PLATFORM_SITE = {
    'xiaohongshu': 'site:xiaohongshu.com',
    'xiachufang': 'site:xiachufang.com',
}


def platform_of(title, murl):
    """判定这条结果属于哪个平台（正文标题或来源域名）。"""
    if PLATFORM_HINT['xiaohongshu'].search(title) or 'xiaohongshu' in murl or 'xhslink' in murl:
        return 'xiaohongshu'
    if PLATFORM_HINT['xiachufang'].search(title) or 'xiachufang' in murl or 'chuimg' in murl:
        return 'xiachufang'
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--per-dish', type=int, default=8)
    ap.add_argument('--site', choices=['xiaohongshu', 'xiachufang', 'both'], default='both')
    ap.add_argument('--focus-only', type=str, default='')
    ap.add_argument('--out-dir', type=str, default='')
    args = ap.parse_args()

    focus = json.load(open(FOCUS_JSON, encoding='utf-8'))
    en = json.load(open(EN_JSON, encoding='utf-8'))
    items = [(idx, name) for idx, name in sorted(focus.items(), key=lambda x: int(x[0]))]
    if args.focus_only:
        want = set(args.focus_only.split(','))
        items = [(i, n) for i, n in items if i in want]
    if args.limit:
        items = items[:args.limit]

    out_root = args.out_dir or os.path.join(ROOT, 'dish-images-social')
    os.makedirs(out_root, exist_ok=True)
    sites = ['xiaohongshu', 'xiachufang'] if args.site == 'both' else [args.site]

    manifest, total_dl = [], 0
    for idx, name in items:
        folder = os.path.join(out_root, f'{int(idx):03d}_{safe_name(name)}')
        os.makedirs(folder, exist_ok=True)
        seen, entries = set(), []
        for site in sites:
            q = f'{PLATFORM_SITE[site]} {name} 做法'
            for turl, murl, title, rel in bing_search(q, name, want=args.per_dish * 3):
                plat = platform_of(title, murl)
                # 必须为平台来源 + 标题相关
                if not rel or plat != site:
                    continue
                key = hashlib.md5(turl.encode()).hexdigest()
                if key in seen:
                    continue
                seen.add(key)
                entries.append((turl, murl, title, plat))
            time.sleep(0.4)

        got, titles, plats = 0, [], {}
        for turl, murl, title, plat in entries:
            if got >= args.per_dish:
                break
            fp = os.path.join(folder, f'{got:02d}_{hashlib.md5(turl.encode()).hexdigest()[:8]}.jpg')
            if download_ok(turl, fp):
                got += 1
                total_dl += 1
                titles.append(title)
                plats[plat] = plats.get(plat, 0) + 1
        manifest.append({'idx': int(idx), 'name': name, 'dir': os.path.basename(folder),
                         'downloaded': got, 'platforms': plats, 'titles': titles,
                         'urls': [e[1] for e in entries[:args.per_dish]]})
        print(f'[{idx:>3}] {name:<8}: {got}张 {plats}', flush=True)

    json.dump(manifest, open(os.path.join(out_root, 'manifest.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=2)
    ok = sum(1 for m in manifest if m['downloaded'] > 0)
    print(f'\n完成：{ok}/{len(manifest)} 道菜有图，共 {total_dl} 张（小红书+下厨房）')
    print(f'输出：{out_root}')


if __name__ == '__main__':
    main()
