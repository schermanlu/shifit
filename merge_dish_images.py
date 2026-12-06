#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食Fit 训练样本合并器：必应泛搜 + 小红书/下厨房 + 大众点评 三源合并
================================================================
- 按菜名目录合并 dish-images/ + dish-images-social/ + dish-images-dianping/
- 用 MD5 内容哈希去重（跨源同图只留一张）
- 统一中心裁剪 256×256 JPEG
- 保存合并清单 manifest.json（含每源贡献统计）
"""
import argparse, json, os, hashlib, io
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent
SOURCES = ['dish-images', 'dish-images-social', 'dish-images-dianping', 'dish-images-tail']


def img_hash(path):
    try:
        im = Image.open(path).convert('RGB')
        # 缩放后哈希，容忍尺寸差异
        im.thumbnail((256, 256))
        buf = io.BytesIO(); im.save(buf, 'JPEG', quality=80)
        return hashlib.md5(buf.getvalue()).hexdigest()
    except Exception:
        return None


def normalize(path, out):
    try:
        im = Image.open(path).convert('RGB')
        w, h = im.size
        s = min(w, h)
        im = im.crop(((w-s)//2, (h-s)//2, (w-s)//2+s, (h-s)//2+s)).resize((256, 256), Image.LANCZOS)
        im.save(out, 'JPEG', quality=85)
        return True
    except Exception:
        return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out-dir', default=str(ROOT / 'dish-images-all'))
    ap.add_argument('--sources', default=','.join(SOURCES))
    args = ap.parse_args()
    sources = [s for s in args.sources.split(',') if s]
    out_root = Path(args.out_dir)
    out_root.mkdir(parents=True, exist_ok=True)

    # 收集所有菜名目录（以索引_菜名为准）
    dish_dirs = {}
    for src in sources:
        base = ROOT / src
        if not base.is_dir():
            continue
        for d in base.iterdir():
            if d.is_dir() and not d.name.startswith('_'):
                dish_dirs.setdefault(d.name, []).append((src, d))

    manifest, total, dedup = [], 0, 0
    for dirname in sorted(dish_dirs):
        out_d = out_root / dirname
        out_d.mkdir(exist_ok=True)
        existing = [f for f in out_d.glob('*.jpg')]
        seen = set()
        src_count = {}
        for f in existing:
            hh = img_hash(f)
            if hh: seen.add(hh)
        for src, d in dish_dirs[dirname]:
            n = 0
            for f in sorted(list(d.glob('*.jpg')) + list(d.glob('*.png')) + list(d.glob('*.webp'))):
                hh = img_hash(f)
                if not hh or hh in seen:
                    dedup += 1
                    continue
                seen.add(hh)
                n += 1
                normalize(f, out_d / f'{src[:3]}_{n:03d}_{hh[:8]}.jpg')
                total += 1
            src_count[src] = n
        cnt = len(list(out_d.glob('*.jpg')))
        manifest.append({'dir': dirname, 'name': dirname.split('_', 1)[-1],
                         'total': cnt, 'by_source': src_count})
        print(f'{dirname:<20} {cnt:>4} 张  {src_count}', flush=True)

    json.dump(manifest, open(out_root / 'manifest.json', 'w', encoding='utf-8'),
              ensure_ascii=False, indent=2)
    print(f'\n合并完成：{len(manifest)} 道菜，本次新增 {total} 张，去重跳过 {dedup} 张')
    print(f'输出：{out_root}')


if __name__ == '__main__':
    main()
