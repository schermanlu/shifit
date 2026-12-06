#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
食Fit · 高频菜精准识别微调脚本
================================================
针对特定高频菜（50–100 道）提升识别精度，两种用法：

【A. 无需图片数据 —— 生成"高频菜聚焦"配置（立即可用）】
  从 208 类模型里挑选高频菜类别，前端推理时对非聚焦类别的 logit 降权，
  相当于把模型能力聚焦到高频菜，Top-K 候选更准。
    python3 finetune_dish_recognizer.py --mode focus --focus-list highfreq

【B. 有标注图片数据 —— 真正的迁移微调（精度最高）】
  加载 ChineseFoodNet 预训练权重(model.pt) → 重建分类头 →
  默认冻结主干只微调分类层；v2 起可解冻主干后 N 个卷积块并延长训练：
    python3 finetune_dish_recognizer.py --mode finetune \
        --data-dir <高频菜图片根目录(按菜名分文件夹)> \
        --base-weights /tmp/CFN-repo/instance/model.pt --quantize

  # 解冻主干最后 2 个卷积块(f4/f3) + 30 轮 + 分层学习率（精度优先）
    python3 finetune_dish_recognizer.py --mode finetune \
        --data-dir /workspace/dish-images-finetune \
        --out-dir /workspace/model-finetuned-v2 \
        --unfreeze-blocks 2 --epochs 30 --backbone-lr 1e-4 --head-lr 1e-3 \
        --strong-aug --label-smoothing 0.05 --patience 10 --quantize

目录结构（模式B）：
  root/<菜名>/*.jpg    文件夹名即菜名，需与 dish-labels.json 中的中文名一致

依赖: torch, onnx, onnxruntime, PIL, numpy, sklearn（onnx 隔离在 /tmp/pylibs）
"""
from __future__ import annotations
import argparse, json, sys, os, time
from pathlib import Path

if Path('/tmp/pylibs').is_dir():
    sys.path.insert(0, '/tmp/pylibs')
if Path('/tmp/CFN-repo').is_dir():
    sys.path.insert(0, '/tmp/CFN-repo')

MODEL_DIR = Path('/workspace/model')
LABELS = MODEL_DIR / 'dish-labels.json'
FOCUS = MODEL_DIR / 'highfreq-focus.json'


def load_labels():
    return {int(k): v for k, v in json.loads(LABELS.read_text(encoding='utf-8')).items()}


# ---------------- 模式 A：生成聚焦配置 ----------------
def mode_focus(focus_name: str):
    """生成前端可用的高频菜聚焦配置（无需训练，立即可用）"""
    labels = load_labels()
    if FOCUS.exists():
        focus = {int(k): v for k, v in json.loads(FOCUS.read_text(encoding='utf-8')).items()}
    else:
        focus = {}
    if not focus:
        print('❌ 未找到高频菜清单 model/highfreq-focus.json'); return False

    name2idx = {v: k for k, v in labels.items()}
    # 校验每个聚焦类都在 208 类里
    valid = {i: n for i, n in focus.items() if i in labels}
    idx_list = sorted(valid)

    cfg = {
        'version': 1,
        'mode': 'logit-focus',
        'name': focus_name,
        'totalClasses': len(labels),
        'focusCount': len(idx_list),
        # 前端对非聚焦类别 logit 的惩罚系数：0.10 表示压到 10%
        # 采用温和值，保留长尾菜被识别的可能，仅提升高频菜优先级
        'penalty': 0.14,
        'focusIndices': idx_list,
        'focusNames': [valid[i] for i in idx_list],
        'note': '高频菜聚焦：推理时对非聚焦类别 logit 乘以 penalty，提升 59 道高频菜的 Top-K 命中率；'
                '候选确认式设计保证误判仍可人工纠正。'
    }
    out = MODEL_DIR / 'focus-config.json'
    out.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'[focus] 高频菜聚焦配置已生成: {out}')
    print(f'  聚焦类别: {len(idx_list)} / {len(labels)} 类')
    print(f'  示例: {cfg["focusNames"][:10]}')
    print(f'  非聚焦惩罚系数: {cfg["penalty"]}')
    return True


# ---------------- 模式 B：真正迁移微调 ----------------
def mode_finetune(data_dir: Path, base_weights: Path, out_dir: Path,
                  epochs: int, img_size: int, quantize: bool,
                  unfreeze_blocks: int = 0, backbone_lr: float = 1e-4,
                  head_lr: float = 1e-3, label_smoothing: float = 0.0,
                  patience: int = 0, seed: int = 42, strong_aug: bool = False,
                  scheduler: str = 'cosine', balanced_sampling: bool = False):
    import torch
    import torch.nn as nn
    from torch.utils.data import Dataset, DataLoader, WeightedRandomSampler
    from torchvision import transforms
    from PIL import Image
    from sklearn.model_selection import train_test_split
    from model.wide_res_net import WideResNet

    labels = load_labels()
    focus = {int(k): v for k, v in json.loads(FOCUS.read_text(encoding='utf-8')).items()}
    # 高频菜中文名 → 原 208 类索引
    name2idx = {v: k for k, v in labels.items()}

    print('[1/6] 收集高频菜图片...')
    samples = []  # (path, 中文菜名)
    for d in sorted(data_dir.iterdir()):
        if not d.is_dir():
            continue
        dish = d.name
        if dish not in name2idx:
            print(f'  跳过未在高频清单/标签表中的目录: {dish}'); continue
        imgs = [f for f in d.iterdir() if f.suffix.lower() in {'.jpg', '.jpeg', '.png', '.bmp', '.webp'}]
        for f in imgs:
            samples.append((f, dish))
    if len(samples) < 20:
        print(f'  ❌ 样本太少({len(samples)})，微调至少需要 20 张图片'); return False

    # 输出类别 = 高频菜清单（按 208 类原索引排序，保持顺序稳定）
    out_classes = sorted({name2idx[n] for _, n in samples})
    cls2out = {orig: o for o, orig in enumerate(out_classes)}
    print(f'  样本数: {len(samples)}, 输出类别数: {len(out_classes)}')

    print('[2/6] 划分训练/验证集...')
    paths = [str(p) for p, _ in samples]
    labs = [cls2out[name2idx[n]] for _, n in samples]
    tr_p, va_p, tr_l, va_l = train_test_split(paths, labs, test_size=0.15,
                                              random_state=seed, stratify=labs)

    class DS(Dataset):
        def __init__(self, ps, ls, tf): self.ps, self.ls, self.tf = ps, ls, tf
        def __len__(self): return len(self.ps)
        def __getitem__(self, i):
            try: img = Image.open(self.ps[i]).convert('RGB')
            except Exception: img = Image.new('RGB', (img_size, img_size), (200, 200, 200))
            return self.tf(img), self.ls[i]

    norm = transforms.Normalize([0.52011104, 0.44459117, 0.30962785],
                                [0.25595631, 0.25862494, 0.26925405])
    if strong_aug:
        # 小样本场景：更强增强抑制过拟合（随机裁剪 + 颜色扰动 + 小角度旋转 + 随机擦除）
        tr_tf = transforms.Compose([
            transforms.RandomResizedCrop(img_size, scale=(0.72, 1.0), ratio=(0.9, 1.1)),
            transforms.RandomHorizontalFlip(),
            transforms.RandomRotation(10),
            transforms.ColorJitter(0.25, 0.25, 0.25, 0.08),
            transforms.ToTensor(), norm,
            transforms.RandomErasing(p=0.25, scale=(0.02, 0.10)),
        ])
    else:
        tr_tf = transforms.Compose([transforms.Resize((img_size, img_size)),
                                    transforms.RandomHorizontalFlip(),
                                    transforms.ColorJitter(0.15, 0.15, 0.15),
                                    transforms.ToTensor(), norm])
    va_tf = transforms.Compose([transforms.Resize((img_size, img_size)),
                                transforms.ToTensor(), norm])
    bs = 16 if len(tr_p) >= 16 else 4
    tr_ds = DS(tr_p, tr_l, tr_tf)
    if balanced_sampling:
        # 类别平衡采样：每个类别被抽中的概率相等，缓解长尾类样本不足
        import collections
        cls_cnt = collections.Counter(tr_l)
        w_per_cls = {c: 1.0 / n for c, n in cls_cnt.items()}
        sample_w = [w_per_cls[c] for c in tr_l]
        sampler = WeightedRandomSampler(sample_w, num_samples=len(tr_l), replacement=True)
        tr_loader = DataLoader(tr_ds, batch_size=bs, sampler=sampler, num_workers=0)
        rare = sorted(cls_cnt.items(), key=lambda x: x[1])[:3]
        print(f'  类别平衡采样已启用：{len(cls_cnt)} 类等概率抽样；最少类样本数 {rare}')
    else:
        tr_loader = DataLoader(tr_ds, batch_size=bs, shuffle=True, num_workers=0)
    va_loader = DataLoader(DS(va_p, va_l, va_tf), batch_size=bs, shuffle=False, num_workers=0)

    print('[3/6] 加载 208 类预训练权重并重建分类头...')
    model = WideResNet(8, 8, 0.0, in_channels=3, labels=208)
    if base_weights.exists():
        sd = torch.load(base_weights, map_location='cpu', weights_only=False)
        model.load_state_dict(sd)
        print('  已加载预训练权重:', base_weights)
    else:
        print('  ⚠ 未找到预训练权重，使用随机初始化（精度会明显下降）')

    in_features = model.f9.in_features
    model.f9 = nn.Linear(in_features, len(out_classes))
    # 冻结全部，再按需解冻主干靠后的卷积块（f4 / f3 / f2 ...）
    for name, p in model.named_parameters():
        p.requires_grad = name.startswith('f9.')
    unfrozen_layers = []
    backbone_params = []
    if unfreeze_blocks > 0:
        for b in range(4, max(0, 4 - unfreeze_blocks), -1):
            layer = f'f{b}.'
            for name, p in model.named_parameters():
                if name.startswith(layer):
                    p.requires_grad = True
                    backbone_params.append(p)
            unfrozen_layers.append(f'f{b}')
        # 末尾 BN(f5) 的 gamma/beta 一并解冻，帮助特征分布适配新类别
        for name, p in model.named_parameters():
            if name.startswith('f5.') and not name.startswith('f5.num_batches_tracked'):
                p.requires_grad = True
                backbone_params.append(p)
        unfrozen_layers.append('f5(BN)')
    head_params = list(model.f9.parameters())

    def set_bn_eval(m):
        # 小 batch 微调时固定 BN running stats，只让 gamma/beta 可学，避免统计漂移
        if isinstance(m, nn.BatchNorm2d):
            m.eval()

    crit = nn.CrossEntropyLoss(label_smoothing=label_smoothing)
    groups = [{'params': head_params, 'lr': head_lr}]
    if backbone_params:
        groups.append({'params': backbone_params, 'lr': backbone_lr})
    optim = torch.optim.AdamW(groups, weight_decay=1e-4)
    sch = None
    if scheduler == 'cosine':
        sch = torch.optim.lr_scheduler.CosineAnnealingLR(optim, T_max=epochs, eta_min=1e-6)
    elif scheduler == 'step':
        sch = torch.optim.lr_scheduler.StepLR(optim, step_size=max(1, epochs // 2), gamma=0.1)

    desc = '冻结主干，只训练分类层' if unfreeze_blocks == 0 else \
           f'解冻主干后 {unfreeze_blocks} 个卷积块 {unfrozen_layers} (lr={backbone_lr}) + 分类层 (lr={head_lr})'
    print(f'[4/6] 微调 {epochs} 轮 ({desc}; head {in_features}→{len(out_classes)}; '
          f'strong_aug={strong_aug}; label_smoothing={label_smoothing})...')

    best, best_epoch, best_state, bad, history = 0.0, 0, None, 0, []
    t0 = time.time()
    for ep in range(epochs):
        model.train(); model.apply(set_bn_eval)
        rl = 0.0
        for x, y in tr_loader:
            optim.zero_grad(); out = model(x); loss = crit(out, y)
            loss.backward(); optim.step(); rl += loss.item() * x.size(0)
        model.eval(); ok = tot = 0
        with torch.no_grad():
            for x, y in va_loader:
                ok += (model(x).argmax(1) == y).sum().item(); tot += y.size(0)
        acc = ok / tot if tot else 0
        history.append({'epoch': ep + 1, 'loss': round(rl / len(tr_p), 4), 'val_acc': round(acc, 4)})
        mark = ''
        if acc > best + 1e-4:
            best, best_epoch = acc, ep + 1
            best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}
            bad = 0; mark = ' ★best'
        else:
            bad += 1
        print(f'  epoch {ep+1}/{epochs}  loss={rl/len(tr_p):.4f}  val_acc={acc:.2%}'
              f'  ({time.time()-t0:.0f}s){mark}')
        if sch: sch.step()
        if patience and bad >= patience:
            print(f'  早停：连续 {patience} 轮未提升'); break
    if best_state:
        model.load_state_dict(best_state)
        print(f'  已恢复最佳权重: val_acc={best:.2%} (epoch {best_epoch})')

    print('[5/6] 导出 ONNX...')
    out_dir.mkdir(parents=True, exist_ok=True)
    model.eval()
    dummy = torch.randn(1, 3, img_size, img_size)
    onnx_fp = out_dir / 'dish-classifier.onnx'
    # 强制传统导出路径(dynamo=False)：新 dynamo 导出会把冻结主干当常量折叠，
    # 导致权重丢失(仅 0.06MB)且量化失败；传统路径可正确导出完整主干。
    try:
        torch.onnx.export(model, dummy, str(onnx_fp), input_names=['input'], output_names=['output'],
                          opset_version=11, do_constant_folding=True, dynamo=False,
                          dynamic_axes={'input': {0: 'batch'}, 'output': {0: 'batch'}})
    except TypeError:
        torch.onnx.export(model, dummy, str(onnx_fp), input_names=['input'], output_names=['output'],
                          opset_version=11, do_constant_folding=True,
                          dynamic_axes={'input': {0: 'batch'}, 'output': {0: 'batch'}})
    print(f'  ONNX: {onnx_fp} ({onnx_fp.stat().st_size/1024/1024:.2f} MB)')

    if quantize:
        print('[5b/6] INT8 动态量化...')
        try:
            import onnx
            from onnxruntime.quantization import quantize_dynamic, QuantType
            q_fp = out_dir / 'dish-classifier-int8.onnx'
            quantize_dynamic(str(onnx_fp), str(q_fp), weight_type=QuantType.QInt8)
            print(f'  量化模型: {q_fp} ({q_fp.stat().st_size/1024/1024:.2f} MB)')
        except Exception as e:
            print(f'  ⚠ 量化失败(可忽略): {e}')

    print('[6/6] 写出新标签表与报告...')
    (out_dir / 'dish-labels.json').write_text(
        json.dumps({str(o): labels[orig] for o, orig in enumerate(out_classes)}, ensure_ascii=False, indent=2),
        encoding='utf-8')
    pre = json.loads((MODEL_DIR / 'preprocess.json').read_text(encoding='utf-8'))
    # 微调训练用 Resize(img_size) 无 CenterCrop，推理必须保持一致（不能用正式模型的 centerCrop=500）
    pre.update({'inputSize': img_size, 'numClasses': len(out_classes), 'centerCrop': 0,
                'modelSource': 'finetuned highfreq (unfrozen backbone)' if unfreeze_blocks else 'finetuned highfreq',
                'top1': round(best, 4),
                'note': '输入 resize 到 inputSize 后 RGB→NCHW，用数据集 mean/std 归一化；'
                        '微调训练未使用 CenterCrop，故 centerCrop=0，勿沿用 208 类正式模型的 500'})
    pre.pop('top5', None)
    (out_dir / 'preprocess.json').write_text(json.dumps(pre, ensure_ascii=False, indent=2), encoding='utf-8')
    (out_dir / 'training_report.json').write_text(json.dumps({
        'mode': 'finetune-v2', 'samples': len(samples), 'classes': len(out_classes),
        'best_val_acc': round(best, 4), 'frozen_backbone': unfreeze_blocks == 0,
        'unfreeze_blocks': unfreeze_blocks, 'unfrozen_layers': unfrozen_layers,
        'backbone_lr': backbone_lr, 'head_lr': head_lr, 'scheduler': scheduler,
        'strong_aug': strong_aug, 'label_smoothing': label_smoothing,
        'balanced_sampling': balanced_sampling,
        'seed': seed, 'epochs_planned': epochs, 'epochs_run': len(history),
        'img_size': img_size, 'quantized': quantize,
        'history': history,
        'note': f'{len(samples)}张/{len(out_classes)}类, 解冻后{unfreeze_blocks}层训练{len(history)}轮; '
                f'val_acc峰值{best:.2%}'
    }, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'✅ 微调完成。最高验证准确率 {best:.2%}。输出目录: {out_dir}')
    print('   如需启用：把输出目录的 onnx/labels/preprocess 覆盖到 model/。')
    return True


def main():
    ap = argparse.ArgumentParser(description='食Fit 高频菜精准识别微调')
    ap.add_argument('--mode', choices=['focus', 'finetune'], default='focus',
                    help='focus=生成聚焦配置(无需图片); finetune=迁移微调(需图片)')
    ap.add_argument('--focus-list', default='highfreq', help='聚焦清单名称(保留参数)')
    ap.add_argument('--data-dir', help='高频菜图片根目录(按菜名分文件夹), finetune 模式必填')
    ap.add_argument('--base-weights', default='/tmp/CFN-repo/instance/model.pt', help='208类预训练权重')
    ap.add_argument('--out-dir', default=str(MODEL_DIR), help='输出目录')
    ap.add_argument('--epochs', type=int, default=12)
    ap.add_argument('--img-size', type=int, default=128)
    ap.add_argument('--quantize', action='store_true', help='导出 INT8 量化 ONNX')
    ap.add_argument('--unfreeze-blocks', type=int, default=0,
                    help='解冻主干最后 N 个卷积块(f4/f3/f2)，0=全冻结(旧行为)')
    ap.add_argument('--backbone-lr', type=float, default=1e-4, help='解冻主干的学习率(小于 head-lr)')
    ap.add_argument('--head-lr', type=float, default=1e-3, help='分类层学习率')
    ap.add_argument('--label-smoothing', type=float, default=0.0, help='标签平滑系数')
    ap.add_argument('--patience', type=int, default=0, help='早停轮数，0=不早停')
    ap.add_argument('--seed', type=int, default=42, help='随机种子')
    ap.add_argument('--strong-aug', action='store_true', help='启用强数据增强(小样本抗过拟合)')
    ap.add_argument('--scheduler', choices=['cosine', 'step', 'none'], default='cosine', help='学习率调度')
    ap.add_argument('--balanced-sampling', action='store_true',
                    help='启用类别平衡采样(WeightedRandomSampler)，缓解长尾类样本不足')
    args = ap.parse_args()

    if args.mode == 'focus':
        ok = mode_focus(args.focus_list)
    else:
        if not args.data_dir:
            print('❌ finetune 模式需要 --data-dir'); return
        ok = mode_finetune(Path(args.data_dir), Path(args.base_weights), Path(args.out_dir),
                           args.epochs, args.img_size, args.quantize,
                           unfreeze_blocks=args.unfreeze_blocks, backbone_lr=args.backbone_lr,
                           head_lr=args.head_lr, label_smoothing=args.label_smoothing,
                           patience=args.patience, seed=args.seed, strong_aug=args.strong_aug,
                           scheduler=args.scheduler, balanced_sampling=args.balanced_sampling)
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
