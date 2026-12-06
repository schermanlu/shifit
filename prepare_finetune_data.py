#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 collect_dish_images.py 采集的「003_麻婆豆腐」格式目录，
适配为 finetune_dish_recognizer.py 要求的纯菜名目录（软链，不复制图片）。

用法：
  python3 prepare_finetune_data.py --src dish-images --out dish-images-finetune
"""
import argparse, json, os, shutil, re
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', default=str(ROOT / 'dish-images'))
    ap.add_argument('--out', default=str(ROOT / 'dish-images-finetune'))
    ap.add_argument('--min-imgs', type=int, default=2, help='少于N张的类别跳过')
    args = ap.parse_args()

    src = Path(args.src)
    out = Path(args.out)
    if not src.is_absolute():
        src = ROOT / src
    if not out.is_absolute():
        out = ROOT / out
    manifest_fp = src / 'manifest.json'
    if not manifest_fp.exists():
        print('❌ 找不到 manifest.json:', manifest_fp)
        return
    manifest = json.load(open(manifest_fp, encoding='utf-8'))

    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)

    total, skipped = 0, []
    name2dir = {}
    for m in manifest:
        name = m['name']
        src_dir = src / m['dir']
        imgs = [f for f in src_dir.iterdir() if f.suffix.lower() in {'.jpg', '.png', '.jpeg', '.webp'}] if src_dir.exists() else []
        if len(imgs) < args.min_imgs:
            skipped.append((name, len(imgs)))
            continue
        # 纯菜名目录名（安全化，但与标签表一致用原名；脚本用 d.name 查 name2idx）
        dst = out / name
        dst.mkdir(exist_ok=True)
        for i, f in enumerate(sorted(imgs)):
            link = dst / f'{i:03d}.jpg'
            os.symlink(str(f.resolve()), str(link))
        total += len(imgs)
        name2dir[name] = str(dst.relative_to(ROOT))

    print(f'✅ 适配完成: {len(name2dir)} 类, {total} 张图片')
    print(f'   输出目录: {out}')
    if skipped:
        print(f'   跳过 {len(skipped)} 类(图片<{args.min_imgs}):')
        for n, c in skipped:
            print(f'     - {n}: {c}张')
    # 保存映射供核对
    json.dump(name2dir, open(out / '_class_map.json', 'w', encoding='utf-8'),
              ensure_ascii=False, indent=2)


if __name__ == '__main__':
    main()
