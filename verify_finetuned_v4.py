#!/usr/bin/env python3
"""独立验证 v3 微调导出的 ONNX 模型精度（FP32 + INT8）。
验证集划分与训练脚本完全一致；用 PIL 直接预处理 + 分批推理，避免内存峰值。"""
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image
from sklearn.model_selection import train_test_split

DATA = Path('/workspace/dish-images-train-v4')
OUT = Path('/workspace/model-finetuned-v4')
SEED = 42
EXT = {'.jpg', '.jpeg', '.png', '.bmp', '.webp'}
MEAN = np.array([0.52011104, 0.44459117, 0.30962785], dtype=np.float32)
STD = np.array([0.25595631, 0.25862494, 0.26925405], dtype=np.float32)

# 1) 复现训练时的样本收集顺序
labels = json.loads((Path('/workspace/model') / 'dish-labels.json').read_text(encoding='utf-8'))
name2idx = {v: k for k, v in labels.items()}
samples = []
for d in sorted(DATA.iterdir()):
    if not d.is_dir():
        continue
    dish = d.name
    if dish not in name2idx:
        continue
    for f in d.iterdir():
        if f.suffix.lower() in EXT:
            samples.append((str(f), dish))
print(f'样本数: {len(samples)}, 菜数: {len(set(n for _, n in samples))}', flush=True)

# 2) 用导出标签表构建 中文名→输出索引 映射
out_labels = json.loads((OUT / 'dish-labels.json').read_text(encoding='utf-8'))
name2out = {v: int(k) for k, v in out_labels.items()}
paths = [p for p, _ in samples]
labs = [name2out[n] for _, n in samples]
_, vp, _, vl = train_test_split(paths, labs, test_size=0.15,
                                random_state=SEED, stratify=labs)
y = np.array(vl)
print(f'验证集: {len(vp)} 张', flush=True)

# 3) PIL 预处理（Resize(128) 双线性 → ToTensor → Normalize），分批
def preprocess(paths, i, n):
    arr = np.empty((n, 3, 128, 128), dtype=np.float32)
    for j, p in enumerate(paths[i:i+n]):
        im = Image.open(p).convert('RGB').resize((128, 128), Image.BILINEAR)
        a = np.asarray(im, dtype=np.float32).transpose(2, 0, 1) / 255.0
        arr[j] = (a - MEAN[:, None, None]) / STD[:, None, None]
    return arr

results = {}
for name in ['dish-classifier.onnx', 'dish-classifier-int8.onnx']:
    fp = OUT / name
    if not fp.exists():
        print(f'{name}: 不存在，跳过', flush=True); continue
    s = ort.InferenceSession(str(fp), providers=['CPUExecutionProvider'])
    inp = s.get_inputs()[0].name
    preds = []
    for i in range(0, len(vp), 32):
        x = preprocess(vp, i, min(32, len(vp) - i))
        out = s.run(None, {inp: x})[0]
        preds.append(out.argmax(1))
    pred = np.concatenate(preds)
    acc = float((pred == y).mean())
    results[name] = round(acc, 4)
    print(f'{name}: shape=({len(pred)},{len(out_labels)}), ORT验证集acc={acc:.2%}, '
          f'大小={fp.stat().st_size/1024/1024:.2f}MB', flush=True)

print('\n=== 对比 ===', flush=True)
print('v3 (2339张/58类) 峰值: 32.76%', flush=True)
for name, acc in results.items():
    print(f'v3 {name}: {acc:.2%}  (差 {(acc-0.3276)*100:+.2f} 个百分点)', flush=True)
(OUT / 'ort_verify.json').write_text(
    json.dumps({'val_samples': len(vp), 'accuracy': results}, ensure_ascii=False, indent=2),
    encoding='utf-8')
