#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食Fit 菜品识别训练脚本
================================================
从 food_chinese_2017 数据集训练轻量菜品分类器，导出 ONNX + 中文标签表。

自动适配三种常见数据集结构：
  A. 按菜名分文件夹:  root/<菜名>/*.jpg        → 文件夹名即标签
  B. 数字编号+映射:   root/<数字>/*.jpg + labels.txt/json   → 用映射表转中文
  C. 标注文件+图片:   root/train.csv 或 annotations.json     → 读路径→标签

用法:
  python3 train_dish_recognizer.py --data-dir <解压后数据集根目录> --out-dir <输出目录>
  python3 train_dish_recognizer.py --probe --data-dir <目录>   # 只探查结构不训练

依赖: torch, torchvision, onnx(在/tmp/pylibs), PIL, numpy, sklearn
"""
from __future__ import annotations
import argparse, os, sys, json, csv, random, shutil
from pathlib import Path
from collections import Counter, defaultdict

# onnx 隔离安装在 /tmp/pylibs
if Path('/tmp/pylibs').is_dir():
    sys.path.insert(0, '/tmp/pylibs')

IMG_EXTS = {'.jpg', '.jpeg', '.png', '.bmp', '.webp'}


# ---------------- 结构探查 ----------------
def probe_structure(root: Path) -> dict:
    """探查数据集目录结构，返回诊断信息"""
    info = {'root': str(root), 'exists': root.exists()}
    if not root.exists():
        return info
    entries = [e for e in root.iterdir()]
    dirs = [e for e in entries if e.is_dir()]
    files = [e for e in entries if e.is_file()]
    info['subdirs_count'] = len(dirs)
    info['root_files'] = [f.name for f in files[:30]]

    # 采样几个子目录
    samples = []
    for d in dirs[:8]:
        imgs = [f for f in d.iterdir() if f.is_file() and f.suffix.lower() in IMG_EXTS]
        samples.append({'dir': d.name, 'img_count': len(imgs),
                        'sample_imgs': [f.name for f in imgs[:3]]})
    info['subdir_samples'] = samples

    # 找标注文件
    ann = [f.name for f in files if f.suffix.lower() in {'.csv', '.json', '.txt'}]
    info['annotation_files'] = ann

    # 统计总图片数（抽样深度2）
    total = 0
    for d in dirs:
        for sub in [d] + [x for x in d.iterdir() if x.is_dir()]:
            total += sum(1 for f in sub.iterdir() if f.is_file() and f.suffix.lower() in IMG_EXTS)
    info['approx_total_images'] = total
    return info


# ---------------- 样本收集 ----------------
def collect_samples(root: Path, max_per_class: int = 0) -> tuple[list, list, str]:
    """返回 (image_paths, labels, structure_type)"""
    samples = []  # (path, label)
    dirs = [e for e in root.iterdir() if e.is_dir()]

    # 检查是否有标注文件优先（结构C）
    ann_files = [f for f in root.iterdir()
                 if f.is_file() and f.suffix.lower() in {'.csv', '.json', '.txt'}]
    for af in ann_files:
        try:
            if af.suffix.lower() == '.csv':
                with open(af, encoding='utf-8-sig') as fh:
                    reader = csv.reader(fh)
                    rows = list(reader)
                for row in rows[1:] if rows else []:
                    if len(row) >= 2:
                        p, lab = row[0].strip(), row[1].strip()
                        fp = root / p
                        if fp.exists():
                            samples.append((fp, lab))
            elif af.suffix.lower() == '.json':
                data = json.loads(af.read_text(encoding='utf-8'))
                items = data if isinstance(data, list) else data.get('annotations', data.get('samples', []))
                for it in items:
                    p = it.get('path') or it.get('image') or it.get('file')
                    lab = it.get('label') or it.get('name') or it.get('class')
                    if p and lab:
                        fp = root / p
                        if fp.exists():
                            samples.append((fp, str(lab)))
            if samples:
                return samples, 'annotation-file:' + af.name
        except Exception as e:
            print(f'  标注文件 {af.name} 解析失败: {e}')

    # 结构A/B：按子目录
    if not dirs:
        return [], 'none'

    # 尝试读映射表（结构B）
    label_map = {}
    for af in ann_files:
        if af.suffix.lower() in {'.txt', '.json'}:
            try:
                if af.suffix.lower() == '.json':
                    d = json.loads(af.read_text(encoding='utf-8'))
                    if isinstance(d, dict):
                        label_map = {str(k): str(v) for k, v in d.items()}
                else:
                    for line in af.read_text(encoding='utf-8').splitlines():
                        parts = line.strip().split()
                        if len(parts) >= 2:
                            label_map[parts[0]] = ' '.join(parts[1:])
                if label_map:
                    break
            except Exception:
                pass

    for d in dirs:
        imgs = [f for f in d.iterdir() if f.is_file() and f.suffix.lower() in IMG_EXTS]
        if max_per_class > 0:
            imgs = imgs[:max_per_class]
        raw_label = d.name
        label = label_map.get(raw_label, raw_label)
        for f in imgs:
            samples.append((f, label))

    stype = 'folder+map' if label_map else 'folder-name'
    return samples, stype


# ---------------- 训练 ----------------
def train(data_dir: Path, out_dir: Path, epochs: int, max_per_class: int, img_size: int):
    import torch
    import torch.nn as nn
    from torch.utils.data import Dataset, DataLoader
    from torchvision import transforms, models
    from sklearn.model_selection import train_test_split
    from PIL import Image

    print('[1/6] 收集样本...')
    samples, stype = collect_samples(data_dir, max_per_class)
    print(f'  结构类型: {stype}, 样本数: {len(samples)}')
    if len(samples) < 20:
        print('  ❌ 样本太少，无法训练'); return False

    labels = sorted(set(l for _, l in samples))
    print(f'  类别数: {len(labels)}')
    print(f'  类别示例: {labels[:15]}')
    label2idx = {l: i for i, l in enumerate(labels)}

    print('[2/6] 划分训练/验证集...')
    paths = [str(p) for p, _ in samples]
    labs = [label2idx[l] for _, l in samples]
    tr_p, va_p, tr_l, va_l = train_test_split(paths, labs, test_size=0.15, random_state=42, stratify=labs)

    class DishDS(Dataset):
        def __init__(self, ps, ls, transform):
            self.ps, self.ls, self.transform = ps, ls, transform
        def __len__(self): return len(self.ps)
        def __getitem__(self, i):
            try:
                img = Image.open(self.ps[i]).convert('RGB')
                return self.transform(img), self.ls[i]
            except Exception:
                img = Image.new('RGB', (img_size, img_size), (200, 200, 200))
                return self.transform(img), self.ls[i]

    norm = transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])
    train_tf = transforms.Compose([
        transforms.Resize((img_size, img_size)),
        transforms.RandomHorizontalFlip(),
        transforms.RandomRotation(10),
        transforms.ColorJitter(0.2, 0.2, 0.2),
        transforms.ToTensor(), norm])
    val_tf = transforms.Compose([
        transforms.Resize((img_size, img_size)), transforms.ToTensor(), norm])

    bs = 32 if len(tr_p) >= 32 else 8
    tr_loader = DataLoader(DishDS(tr_p, tr_l, train_tf), batch_size=bs, shuffle=True, num_workers=0)
    va_loader = DataLoader(DishDS(va_p, va_l, val_tf), batch_size=bs, shuffle=False, num_workers=0)

    print('[3/6] 加载 MobileNetV3-Small 预训练模型...')
    try:
        weights = models.MobileNet_V3_Small_Weights.IMAGENET1K_V1
        model = models.mobilenet_v3_small(weights=weights)
        print('  使用 ImageNet 预训练权重')
    except Exception as e:
        print(f'  预训练权重下载失败({e})，使用随机初始化')
        model = models.mobilenet_v3_small(weights=None)
    in_features = model.classifier[-1].in_features
    model.classifier[-1] = nn.Linear(in_features, len(labels))
    model.train()

    crit = nn.CrossEntropyLoss()
    optim = torch.optim.Adam(model.parameters(), lr=1e-4)
    device = torch.device('cpu')
    model.to(device)

    print(f'[4/6] 训练 {epochs} 轮 (CPU, 样本 {len(tr_p)} 训练 / {len(va_p)} 验证)...')
    best_acc = 0.0
    for ep in range(epochs):
        model.train(); run_loss = 0.0
        for x, y in tr_loader:
            optim.zero_grad()
            out = model(x)
            loss = crit(out, y)
            loss.backward(); optim.step()
            run_loss += loss.item() * x.size(0)
        model.eval(); correct = 0; total = 0
        with torch.no_grad():
            for x, y in va_loader:
                pred = model(x).argmax(1)
                correct += (pred == y).sum().item(); total += y.size(0)
        acc = correct / total if total else 0
        if acc > best_acc: best_acc = acc
        print(f'  epoch {ep+1}/{epochs}  loss={run_loss/len(tr_p):.4f}  val_acc={acc:.2%}')
    print(f'  最佳验证准确率: {best_acc:.2%}')

    print('[5/6] 导出 ONNX...')
    out_dir.mkdir(parents=True, exist_ok=True)
    model.eval()
    dummy = torch.randn(1, 3, img_size, img_size)
    onnx_path = out_dir / 'dish-classifier.onnx'
    try:
        import onnx  # noqa
        torch.onnx.export(model, dummy, str(onnx_path),
                          input_names=['input'], output_names=['output'],
                          opset_version=11, do_constant_folding=True,
                          dynamic_axes={'input': {0: 'batch'}, 'output': {0: 'batch'}})
        import os
        print(f'  ONNX 导出成功: {onnx_path} ({os.path.getsize(onnx_path)/1024/1024:.2f} MB)')
    except Exception as e:
        print(f'  ⚠ ONNX 导出失败: {e}')

    print('[6/6] 写出中文标签表...')
    labels_path = out_dir / 'dish-labels.json'
    label_data = {str(i): labels[i] for i in range(len(labels))}
    labels_path.write_text(json.dumps(label_data, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'  标签表: {labels_path} ({len(labels)} 类)')

    # 写训练报告
    report = {
        'structure': stype, 'total_samples': len(samples), 'classes': len(labels),
        'best_val_acc': round(best_acc, 4), 'img_size': img_size, 'epochs': epochs,
        'labels': labels, 'onnx_size_mb': round(onnx_path.stat().st_size/1024/1024, 2) if onnx_path.exists() else 0
    }
    (out_dir / 'training_report.json').write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print('✅ 训练完成')
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data-dir', required=True)
    ap.add_argument('--out-dir', default='/workspace/model')
    ap.add_argument('--probe', action='store_true', help='只探查结构不训练')
    ap.add_argument('--epochs', type=int, default=8)
    ap.add_argument('--max-per-class', type=int, default=0, help='每类最多样本数,0=全部')
    ap.add_argument('--img-size', type=int, default=224)
    args = ap.parse_args()

    root = Path(args.data_dir)
    print('=== 数据集结构探查 ===')
    info = probe_structure(root)
    print(json.dumps(info, ensure_ascii=False, indent=2))

    if args.probe:
        return
    train(root, Path(args.out_dir), args.epochs, args.max_per_class, args.img_size)


if __name__ == '__main__':
    main()
