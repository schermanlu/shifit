#!/usr/bin/env python3
"""生成食Fit v3.2 完整交付包（目录 + zip）。
包含：H5 源码、数据、OCR、正式模型、增强模型、APK、采集/训练脚本、报告文档。
"""
import os, shutil, zipfile
from pathlib import Path

ROOT = Path('/workspace')
OUT = ROOT / '食Fit-完整交付包-v3.2'
ZIP = ROOT / '食Fit-完整交付包-v3.2.zip'

# (源相对路径, 目标相对路径) —— 目标相对 OUT
FILES = []
# 1. H5 源码与数据（运行时必需）
for f in ['index.html', 'dish-recognizer.js', 'dishes-ext.js', 'dishes-quick.js',
          'dishes-homecook.js', 'recipes.json', 'recipe-nutrition.js', 'wellness.js',
          'decision.js', 'exercise-import.js', 'usda-foods.js', 'usda-ref.js']:
    FILES.append((f, f))
# 2. OCR 运行时
for f in sorted((ROOT / 'ocr').glob('*')):
    if f.is_file():
        FILES.append((f'rel:ocr/{f.name}', f'ocr/{f.name}'))
# 3. 正式模型（208 类）
for f in sorted((ROOT / 'model').rglob('*')):
    if f.is_file():
        FILES.append((f'rel:{f.relative_to(ROOT)}', f'model/{f.relative_to(ROOT / "model")}'))
# 4. 增强模型（v2/v3/v4 实验模型）
for ver in ['model-finetuned-v2', 'model-finetuned-v3', 'model-finetuned-v4']:
    for f in sorted((ROOT / ver).glob('*')):
        if f.is_file():
            FILES.append((f'rel:{f.relative_to(ROOT)}', f'实验模型/{ver}/{f.name}'))
# 5. APK
FILES.append(('食Fit-v3.2.apk', '安卓APK/食Fit-v3.2.apk'))
# 6. 训练/采集脚本
for f in ['train_dish_recognizer.py', 'finetune_dish_recognizer.py', 'export_cfn_onnx.py',
          'collect_dish_images.py', 'collect_dish_images_social.py', 'collect_dish_images_dianping.py',
          'merge_dish_images.py', 'prepare_finetune_data.py', 'dianping_dish_ids.json',
          'verify_finetuned_v3.py', 'verify_finetuned_v4.py', 'diagnose_v3_v4.py',
          'plot_finetune_v3.py', 'plot_finetune_v4.py']:
    FILES.append((f, f'脚本/{f}'))
# 7. 报告与文档
for f in ['README.md', 'PRD-食Fit智能外卖推荐.md',
          '食Fit-大众点评菜品图采集报告.md', '食Fit-高频菜微调v2训练报告.md',
          '食Fit-高频菜微调v3训练报告.md', '食Fit-高频菜微调v4实验报告.md',
          '食Fit-竞品分析与开发方向.html', '食Fit-菜品训练样本采集报告.html',
          '食Fit-菜品识别映射体检报告.html']:
    FILES.append((f, f'文档/{f}'))

def src_path(s):
    return ROOT / s[4:] if s.startswith('rel:') else ROOT / s

def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    copied, missing = 0, []
    seen = set()
    for src_spec, dst_rel in FILES:
        if dst_rel in seen:
            continue
        seen.add(dst_rel)
        src = src_path(src_spec)
        dst = OUT / dst_rel
        if not src.exists():
            missing.append(src_spec); continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        copied += 1
    print(f'复制文件: {copied}, 缺失: {len(missing)}')
    if missing:
        print('缺失清单:', missing)

    # 写清单
    lines = ['# 食Fit v3.2 完整交付包\n', f'文件总数: {copied}\n', '\n## 目录结构\n']
    for f in sorted(OUT.rglob('*')):
        if f.is_file():
            rel = f.relative_to(OUT)
            lines.append(f'- {rel} ({f.stat().st_size} bytes)\n')
    (OUT / '交付清单.md').write_text(''.join(lines), encoding='utf-8')

    # 打 zip
    if ZIP.exists():
        ZIP.unlink()
    with zipfile.ZipFile(ZIP, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for f in sorted(OUT.rglob('*')):
            if f.is_file():
                z.write(f, f'{OUT.name}/{f.relative_to(OUT)}')
    print(f'ZIP: {ZIP} ({ZIP.stat().st_size/1024/1024:.1f} MB)')
    print(f'目录: {OUT}')

if __name__ == '__main__':
    main()
