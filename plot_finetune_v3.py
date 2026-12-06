#!/usr/bin/env python3
"""生成 v3 微调训练曲线（对比 v2 与冻结基线）"""
import json, matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from pathlib import Path

r = json.loads(Path('/workspace/model-finetuned-v3/training_report.json').read_text())
h = r['history']
ep = [x['epoch'] for x in h]
acc = [x['val_acc'] * 100 for x in h]
loss = [x['loss'] for x in h]
best_ep = max(h, key=lambda x: x['val_acc'])['epoch']
peak = max(acc)

fig, (a1, a2) = plt.subplots(1, 2, figsize=(12, 4.6))
a1.plot(ep, acc, '-o', color='#d62728', ms=4, lw=2, label='v3 unfrozen (2339 imgs)')
a1.axhline(30.28, ls='--', color='#ff7f0e', lw=1.5, label='v2 peak 30.28%')
a1.axhline(21.13, ls='--', color='#888', lw=1.5, label='v1 frozen 21.13%')
a1.axvline(best_ep, ls=':', color='#d62728', lw=1, alpha=.6)
a1.set(xlabel='epoch', ylabel='val_acc (%)', title='Validation Accuracy', ylim=(0, max(40, peak + 5)))
a1.legend(fontsize=8); a1.grid(alpha=.3)
a2.plot(ep, loss, '-o', color='#1f77b4', ms=4, lw=2)
a2.set(xlabel='epoch', ylabel='train loss', title='Train Loss'); a2.grid(alpha=.3)
fig.suptitle(f'ShiFit finetune v3 - 2339 imgs / 58 classes, peak {peak:.2f}% @ ep{best_ep}', fontsize=12)
fig.tight_layout()
fig.savefig('/workspace/食Fit-微调v3-训练曲线.png', dpi=150)
print(f'曲线图已生成: peak {peak:.2f}% @ epoch {best_ep}')
