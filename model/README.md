# 菜品识别模型说明

## 当前状态：已接入真实识别模型 ✅

食Fit 的「拍菜品」通道使用本地 ONNX 推理引擎（`dish-recognizer.js`），
**已内置来自 ChineseFoodNet 的真实 208 类菜品分类模型**，无需联网、不上传图片。

## 模型来源

| 项目 | 内容 |
|---|---|
| 来源仓库 | https://github.com/schermanlu/ChineseFoodNet-Resnet50 |
| 基础数据集 | ChineseFoodNet（208 类中餐菜，约 18 万张） |
| 模型结构 | WideResNet(8, 8, dropout=0)，约 5.2M 参数 |
| 精度 | Top-1 68.93% / Top-5 91.09%（仓库报告） |
| 输入 | 128×128 RGB，CenterCrop(500) + 数据集专用归一化 |
| 格式 | ONNX（opset 18，3.03 MB 自包含单文件） |

## 目录文件

| 文件 | 说明 |
|---|---|
| `dish-classifier.onnx` | 208 类分类模型（3.03 MB，自包含权重） |
| `dish-labels.json` | 数字类别 → 中文菜名映射（208 类） |
| `dish-labels-en.json` | 数字类别 → 英文菜名映射 |
| `preprocess.json` | 预处理配置（输入尺寸/均值/方差/中心裁剪） |
| `ort/ort.min.js` | onnxruntime-web 1.20.0 推理引擎（本地） |
| `ort/ort-wasm-simd-threaded.mjs` | WASM 胶水层 |
| `ort/ort-wasm-simd-threaded.wasm` | WASM 运行时（10.7 MB） |
| `training_report.json` | 模型报告 |

## 工作原理

1. 页面加载时 `DishRecognizer.prepare()` 自动探测模型与标签表
2. 探测成功 → 启用 ONNX 后端；失败 → 自动回退到颜色特征占位识别
3. 识别结果以 **Top-5 候选 + 置信度** 呈现，用户确认后才记一餐/加入推荐（候选确认式）
4. 推理引擎与 WASM 已本地化到 `model/ort/`，**完全离线可用**，无 CDN 依赖

## 为什么不需要 20G 数据集

用户原数据集 `C:\Github\food_chinese_2017` 位于 Windows 本机，Linux 沙箱无法访问。
但上述 GitHub 仓库提供了**已训练好的 208 类模型权重**（`instance/model.pt`）和**中文菜名表**（`class_names.xls`），
因此直接转换为 ONNX 即可启用真实识别，无需重新采集/标注 18 万张图片。

## 候选确认式设计

识别结果永远作为**候选**呈现（Top-5 + 置信度 + 引擎标识），
用户点选后才写入营养库/记一餐，并提供「都不是？手动搜索」兜底，避免误判直接入库。

## 验证结果

- 导出 ONNX 与 PyTorch 原模型输出误差 < 1.5e-06，完全一致
- 浏览器端对真实菜品图识别 Top3：水煮肉片 / 冰糖雪梨 / 麻辣香锅，与 PyTorch 逐项吻合
- 全部交互回归测试通过（记一餐 / 加入推荐 / OCR 通道 / 候选确认）

## 三项增强（v3.1 已实施 ✅）

### 1. 高频菜精准识别（微调 + 聚焦）
- `finetune_dish_recognizer.py` 提供两种模式：
  - `--mode focus`：无需图片，从 208 类里聚焦 59 道高频菜，生成 `focus-config.json`。
    推理时对非聚焦类别 logit 降权（penalty 0.14），提升高频菜 Top-K 命中率，立即可用。
  - `--mode finetune`：有高频菜标注图片时，加载 model.pt 预训练权重 → 冻结主干 →
    只微调分类层 → 导出 ONNX，可加 `--quantize` 导出 INT8 量化版（实测 2.17MB→0.57MB）。
- 高频菜清单：`highfreq-focus.json`（59 道，源自 208 类标签）。
- 用法示例：
  ```
  python3 finetune_dish_recognizer.py --mode focus
  python3 finetune_dish_recognizer.py --mode finetune --data-dir <图片根目录> --quantize
  ```
- 微调产物覆盖到 `model/` 即刻生效（onnx/labels/preprocess）。

### 2. WASM 体积优化（Android 端透明 gzip）
- 运行时 WASM 从 11.2 MB gzip 压缩到 2.96 MB（−73.6%），APK 内以 `.wasm.gz` 存储。
- Android 本地 HTTP 服务检测到同名 `.gz` 时自动 GZIPInputStream 解压后返回，
  `Content-Type: application/wasm` 不变，**JS 零改动、浏览器零兼容风险**。
- 解压后字节与原始 wasm 完全一致（md5 `abbac5fa…` 校验通过）。
- Web 在线版沿用未压缩 wasm（由标准 HTTP 服务器 gzip，不受影响）。

### 3. 类别覆盖互补（中餐 + 西式快餐）
- 占位引擎关键词表从 60 道扩到约 100 道，新增 40 个西式快餐/连锁外卖词
  （巨无霸、麦辣鸡腿堡、香辣鸡翅、拿铁、珍珠奶茶、菲力牛排、三文鱼寿司等）。
- `recognize()` 升级为**双引擎融合**：ONNX（208 类中餐为主）负责中餐精度，
  占位关键词补齐 208 类之外的西式快餐候选，去重后按置信度排序。
- 西式候选标注 `engine=keyword-west`，候选 UI 显示"本地 ONNX 模型 + 西式快餐关键词互补"。
- 候选确认式设计保证任何误判都可人工纠正/纠错，不直接写入营养库。
