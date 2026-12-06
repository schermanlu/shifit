#!/usr/bin/env bash
# 食Fit → GitHub 手动推送脚本（含占位符）
# 用法：
#   1. 先在 GitHub 网页 https://github.com/new 创建一个空仓库，名字填 shifit
#      ⚠ 不要勾选 README / .gitignore / License，保持仓库完全空白
#   2. 把下面两个占位符替换成你自己的值
#   3. 在 /workspace 目录执行： bash push-to-github-manual.sh
set -e

# ============ 只需改这两行 ============
GH_USER="<YOUR_GITHUB_USERNAME>"      # 例如：zhangsan
GH_PAT="<YOUR_PERSONAL_ACCESS_TOKEN>" # ghp_ 开头的 token，需 repo 权限
# =====================================

cd /workspace

echo "======= 食Fit → GitHub 推送 ======="

# 1) 校验占位符是否已替换
if [[ "$GH_USER" == "<YOUR_GITHUB_USERNAME>" || "$GH_PAT" == "<YOUR_PERSONAL_ACCESS_TOKEN>" ]]; then
  echo "❌ 请先替换 GH_USER 和 GH_PAT 占位符"; exit 1
fi

# 2) 设置带 token 的远程地址（token 不写入任何文件，仅本次进程使用）
git remote remove origin 2>/dev/null || true
git remote add origin "https://${GH_USER}:${GH_PAT}@github.com/${GH_USER}/shifit.git"

# 3) 验证能否连上目标仓库（首次推送前先确认仓库已创建）
echo "[1/3] 验证仓库连接..."
if ! git ls-remote origin HEAD >/dev/null 2>&1; then
  echo "❌ 连接失败。请确认："
  echo "   - GitHub 网页已创建空仓库 shifit"
  echo "   - 用户名正确、token 有效且含 repo 权限"
  echo "   - 若 token 含 @ / : 等特殊字符，需做 URL 编码"
  exit 1
fi
echo "[OK] 仓库可连接"

# 4) 推送 main 分支
echo "[2/3] 推送 main 分支..."
git push -u origin main

# 5) 安全收尾：把 URL 中的 token 抹掉，避免残留在 .git/config
git remote set-url origin "https://github.com/${GH_USER}/shifit.git"
echo "[OK] 已清除远程地址中的 token"

echo "[3/3] 验证推送结果..."
git ls-remote origin HEAD | head -1
echo "======= 完成！仓库地址：https://github.com/${GH_USER}/shifit ======="
