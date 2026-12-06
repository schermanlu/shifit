#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 ChineseFoodNet-Resnet50 仓库的 model.pt (WideResNet 208类) 导出为 ONNX,
并生成中文菜名标签表 + 接入食Fit dish-recognizer.js 所需的配置。

model.pt: WideResNet(depth=8, width_factor=8, dropout=0, in_channels=3, labels=208)
输入: 128x128 RGB, 归一化 mean/std 为数据集统计值
输出: [1,208] logits
"""
import sys, json, shutil
from pathlib import Path

if Path('/tmp/pylibs').is_dir():
    sys.path.insert(0, '/tmp/pylibs')
sys.path.insert(0, '/tmp/CFN-repo')

import torch
import pandas as pd
from model.wide_res_net import WideResNet

REPO = Path('/tmp/CFN-repo')
OUT = Path('/workspace/model')

print('[1/5] 构建网络并加载权重...')
model = WideResNet(8, 8, 0.0, in_channels=3, labels=208)
sd = torch.load(REPO / 'instance/model.pt', map_location='cpu', weights_only=False)
model.load_state_dict(sd)
model.eval()
print('  权重加载成功, 参数量:', sum(p.numel() for p in model.parameters()))

print('[2/5] 验证前向推理(128x128)...')
dummy = torch.randn(1, 3, 128, 128)
with torch.no_grad():
    out = model(dummy)
print('  输出shape:', tuple(out.shape))

print('[3/5] 导出 ONNX (opset 11, 动态batch)...')
OUT.mkdir(parents=True, exist_ok=True)
onnx_path = OUT / 'dish-classifier.onnx'
torch.onnx.export(
    model, dummy, str(onnx_path),
    input_names=['input'], output_names=['output'],
    opset_version=11, do_constant_folding=True,
    dynamic_axes={'input': {0: 'batch'}, 'output': {0: 'batch'}}
)
import os
print(f'  导出成功: {onnx_path} ({os.path.getsize(onnx_path)/1024/1024:.2f} MB)')

print('[4/5] 生成中文菜名标签表...')
df = pd.read_excel(REPO / 'class_names.xls')
# 列: num, chname, enname
labels = {}
labels_en = {}
ncols = df.shape[1]
for _, row in df.iterrows():
    try:
        idx = int(row.iloc[0])
    except Exception:
        continue  # 跳过表头行
    labels[str(idx)] = str(row.iloc[1]).strip()
    if ncols > 2:
        labels_en[str(idx)] = str(row.iloc[2]).strip()
assert len(labels) == 208, f'期望208类, 实际{len(labels)}'
(OUT / 'dish-labels.json').write_text(
    json.dumps(labels, ensure_ascii=False, indent=2), encoding='utf-8')
(OUT / 'dish-labels-en.json').write_text(
    json.dumps(labels_en, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'  标签表生成: {len(labels)} 类')
print('  示例:', {k: labels[k] for k in list(labels.keys())[:8]})

print('[5/5] 写出预处理配置(供前端推理使用)...')
preprocess = {
    'inputSize': 128,
    'mean': [0.52011104, 0.44459117, 0.30962785],
    'std': [0.25595631, 0.25862494, 0.26925405],
    'centerCrop': 500,
    'numClasses': 208,
    'modelSource': 'ChineseFoodNet-Resnet50 / WideResNet8x8 (model.pt)',
    'top1': 0.6893,
    'top5': 0.9109,
    'note': '输入需先centerCrop到500再resize到128; 通道顺序RGB; 归一化用数据集mean/std'
}
(OUT / 'preprocess.json').write_text(
    json.dumps(preprocess, ensure_ascii=False, indent=2), encoding='utf-8')
print('  预处理配置:', preprocess)

# 训练报告
report = {
    'source': 'https://github.com/schermanlu/ChineseFoodNet-Resnet50',
    'model': 'WideResNet(8,8,0.0) trained on ChineseFoodNet 208 classes',
    'classes': 208, 'input_size': 128,
    'val_top1': 0.6893, 'val_top5': 0.9109,
    'onnx_size_mb': round(os.path.getsize(onnx_path)/1024/1024, 2),
    'method': '直接使用仓库已训练模型导出ONNX, 无需20G数据集'
}
(OUT / 'training_report.json').write_text(
    json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')

# 验证 ONNX Runtime 可加载
import onnxruntime as ort
import numpy as np
sess = ort.InferenceSession(str(onnx_path), providers=['CPUExecutionProvider'])
i = sess.get_inputs()[0]; o = sess.get_outputs()[0]
y = sess.run([o.name], {i.name: np.random.randn(1,3,128,128).astype(np.float32)})[0]
print(f'  验证ONNX推理: 输入{i.shape} 输出{y.shape} ✅')
print('✅ 全部完成')
