# 食Fit 高频菜识别微调 v2 训练报告

> 实验目标：在 v1「冻结主干、只训分类层」峰值验证准确率 21.13% 的基础上，通过**解冻主干后几层 + 延长训练**进一步提升高频菜识别精度。
> 结论：**峰值验证准确率 30.28%**（epoch 21），较 v1 绝对提升 **9.15 个百分点**，相对提升 **43.3%**。

## 1. 实验配置对比

| 项目 | v1（上一版） | v2（本次） |
|---|---|---|
| 数据 | 944 张 / 58 类 | 同左（相同划分，seed=42） |
| 主干 | 全部冻结 | **解冻 f4、f3 及末端 BN(f5)** |
| 学习率 | 分类头 1e-3 | **主干 1e-4 / 分类头 1e-3（分层）** |
| 训练轮数 | 12 | **30（cosine 调度）** |
| 数据增强 | Resize + 翻转 + 轻度 ColorJitter | **随机裁剪 + 翻转 + 旋转 10° + ColorJitter + RandomErasing** |
| 正则 | 无 | **标签平滑 0.05 + AdamW weight_decay 1e-4 + BN 统计冻结** |
| 权重选择 | 最后一轮 | **保存/恢复验证集最佳权重（早停 patience=12）** |

## 2. 结果

| 指标 | v1 | v2 | 变化 |
|---|---|---|---|
| 峰值 val_acc | 21.13% | **30.28%** | +9.15pp（相对 +43.3%） |
| 达到峰值轮次 | epoch 11 | epoch 21 | — |
| 训练 loss（末轮） | — | 1.98 | 持续下降，未发散 |
| ONNX 大小 | 2.40 MB | 2.39 MB | 基本不变 |
| INT8 大小 | 0.57 MB | 0.62 MB | 略增（解冻层权重入图） |

关键训练节点：epoch 3 → 13.38%，epoch 8 → 21.13%（追平 v1），epoch 11 → 26.06%，epoch 14 → 28.17%，**epoch 21 → 30.28%（最佳）**，末轮 28.17%（高位震荡，早停机制保留了最佳权重）。

训练曲线见 `食Fit-微调v2-训练曲线.png`。

## 3. 模型产物与验证

输出目录：`/workspace/model-finetuned-v2/`

| 文件 | 说明 |
|---|---|
| `dish-classifier.onnx` | FP32，2.39 MB |
| `dish-classifier-int8.onnx` | INT8 动态量化，0.62 MB |
| `dish-labels.json` | 58 类新标签表（按原 208 类索引排序） |
| `preprocess.json` | 128×128、CenterCrop 500、均值方差归一化 |
| `training_report.json` | 完整参数与逐轮 history |

**ONNX Runtime 独立验证**：FP32 与 INT8 在 142 张验证集上输出 shape 均为 `(142, 58)`，准确率均 **30.28%**，与 PyTorch 训练结果完全一致，量化无损。

## 4. 结论与建议

1. **方法有效**：解冻主干后两层 + 分层学习率 + 延长训练，把高频菜 58 类识别从 21.13% 提升到 30.28%，且强增强下验证集仍持续上升，说明 v1 的主要瓶颈确实是「冻结主干导致特征无法适配新类别」+「训练不足」。
2. **仍不建议直接替换线上 208 类正式模型**：本模型只覆盖 58 道高频菜，30.28% 的 top-1 也不够高。推荐作为**可选增强**：在高频菜候选确认场景下与现有 `focus-config.json` 配合；误判仍由 Top-K 候选 + 人工确认兜底。
3. **进一步提升的方向**：
   - 数据是首要瓶颈：58 类中位数仅 12 张/类（最少 2 张、最多 22 张），且网络采集图片存在噪声；优先扩充每类到 50–100 张干净样本。
   - 可试解冻 f2（3 层）或更高输入分辨率（160/192），但 CPU 训练耗时将显著增加。
   - 类别不均衡可采用加权采样 / focal loss。
   - 训练曲线末段在 28–30% 震荡，可加更激进的 lr 衰减或更多轮次微调。

## 5. 复现命令

```bash
python3.11 /workspace/finetune_dish_recognizer.py --mode finetune \
  --data-dir /workspace/dish-images-finetune \
  --out-dir /workspace/model-finetuned-v2 \
  --unfreeze-blocks 2 --epochs 30 \
  --backbone-lr 1e-4 --head-lr 1e-3 \
  --strong-aug --label-smoothing 0.05 --patience 12 \
  --seed 42 --scheduler cosine --quantize
```

完整训练日志：`/workspace/model-finetuned-v2-train.log`
