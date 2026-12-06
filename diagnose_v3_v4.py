#!/usr/bin/env python3
"""诊断 v3 vs v4：对比整体准确率、宏平均准确率、头部/长尾分组召回。
判断类别平衡采样是否以牺牲头部类为代价提升了长尾类。"""
import json
from pathlib import Path
import numpy as np
import onnxruntime as ort
from PIL import Image
from sklearn.model_selection import train_test_split

MEAN = np.array([0.52011104, 0.44459117, 0.30962785], dtype=np.float32)
STD = np.array([0.25595631, 0.25862494, 0.26925405], dtype=np.float32)
EXT = {'.jpg', '.jpeg', '.png', '.bmp', '.webp'}

def load_val(data_dir, out_dir, seed=42):
    labels = json.loads((Path('/workspace/model') / 'dish-labels.json').read_text(encoding='utf-8'))
    name2idx = {v: k for k, v in labels.items()}
    samples = []
    for d in sorted(Path(data_dir).iterdir()):
        if not d.is_dir() or d.name not in name2idx: continue
        for f in d.iterdir():
            if f.suffix.lower() in EXT: samples.append((str(f), d.name))
    out_labels = json.loads((Path(out_dir) / 'dish-labels.json').read_text(encoding='utf-8'))
    name2out = {v: int(k) for k, v in out_labels.items()}
    paths = [p for p, _ in samples]; labs = [name2out[n] for _, n in samples]
    _, vp, _, vl = train_test_split(paths, labs, test_size=0.15, random_state=seed, stratify=labs)
    # 每类在完整数据集中的样本数
    from collections import Counter
    cls_cnt = Counter(labs)
    return vp, np.array(vl), out_labels, cls_cnt

def predict(vp, onnx_path):
    s = ort.InferenceSession(str(onnx_path), providers=['CPUExecutionProvider'])
    inp = s.get_inputs()[0].name
    preds = []
    for i in range(0, len(vp), 32):
        arr = np.empty((min(32, len(vp)-i), 3, 128, 128), dtype=np.float32)
        for j, p in enumerate(vp[i:i+32]):
            im = Image.open(p).convert('RGB').resize((128, 128), Image.BILINEAR)
            a = np.asarray(im, dtype=np.float32).transpose(2,0,1) / 255.0
            arr[j] = (a - MEAN[:,None,None]) / STD[:,None,None]
        preds.append(s.run(None, {inp: arr})[0].argmax(1))
    return np.concatenate(preds)

def metrics(y, pred, ncls, cls_cnt, name2out):
    per_cls = {}
    for ci in range(ncls):
        mask = y == ci
        if mask.sum() == 0: continue
        per_cls[ci] = (pred[mask] == ci).mean()
    macro = np.mean(list(per_cls.values()))
    weighted = np.mean([per_cls[ci] * (y==ci).sum() for ci in per_cls]) / len(y)
    # 按训练集类样本数分组：头部 >=40，长尾 <40
    out2name = {v:k for k,v in name2out.items()}
    head = [per_cls[ci] for ci in per_cls if cls_cnt[ci] >= 40]
    tail = [per_cls[ci] for ci in per_cls if cls_cnt[ci] < 40]
    return dict(overall=float((pred==y).mean()), macro=float(macro), weighted=float(weighted),
                head=float(np.mean(head)) if head else 0, tail=float(np.mean(tail)) if tail else 0,
                n_head=len(head), n_tail=len(tail), per_cls=per_cls)

results = {}
for tag, data, out in [('v3','dish-images-train-v3','model-finetuned-v3'),
                        ('v4','dish-images-train-v4','model-finetuned-v4')]:
    vp, y, labels, cls_cnt = load_val(data, out)
    pred = predict(vp, Path(out)/'dish-classifier.onnx')
    m = metrics(y, pred, len(labels), cls_cnt, labels)
    results[tag] = m
    print(f'{tag}: 验证集{len(y)}张  overall={m["overall"]:.2%}  macro={m["macro"]:.2%}  '
          f'head(≥40张,{m["n_head"]}类)={m["head"]:.2%}  tail(<40张,{m["n_tail"]}类)={m["tail"]:.2%}')

print('\n=== 共同类别逐一对比（按v4训练集样本数排序）===')
v3n = {k:v for k,v in results['v3']['per_cls'].items()}
v4n = {k:v for k,v in results['v4']['per_cls'].items()}
labels3 = json.loads(Path('model-finetuned-v3/dish-labels.json').read_text())
labels4 = json.loads(Path('model-finetuned-v4/dish-labels.json').read_text())
cls_cnt4 = results['_cnt4'] if '_cnt4' in results else None
# 用菜名对齐
n2o3 = {v:int(k) for k,v in labels3.items()}
n2o4 = {v:int(k) for k,v in labels4.items()}
# 重新取v4 cls_cnt by name
vp4, y4, lab4, cnt4 = load_val('dish-images-train-v4','model-finetuned-v4')
o2n4 = {int(k):v for k,v in lab4.items()}
rows = []
for name, ci4 in n2o4.items():
    if name not in n2o3: continue
    ci3 = n2o3[name]
    rows.append((name, cnt4[ci4], v3n.get(ci3,0), v4n.get(ci4,0)))
rows.sort(key=lambda x: x[1])
improved = [r for r in rows if r[3] > r[2]]
print(f'共同类别 {len(rows)} 个；v4 提升 {len(improved)} 个')
print('v4提升最多的长尾类:')
for r in sorted(improved, key=lambda x:-(x[3]-x[2]))[:8]:
    print(f'  {r[0]:<10} {r[1]:>3}张  v3={r[2]:.0%} → v4={r[3]:.0%}  ({r[3]-r[2]:+.0%})')
print('v4下降最多的类:')
for r in sorted([r for r in rows if r[3]<=r[2]], key=lambda x:(x[3]-x[2]))[:8]:
    print(f'  {r[0]:<10} {r[1]:>3}张  v3={r[2]:.0%} → v4={r[3]:.0%}  ({r[3]-r[2]:+.0%})')

Path('model-finetuned-v4/diagnosis.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
