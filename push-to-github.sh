#!/usr/bin/env bash
# 食Fit 源码推送到 GitHub —— 一键脚本
# 用法：把本文件和源码放在同一目录，然后执行： bash push-to-github.sh
set -e

echo "======= 食Fit -> GitHub 推送脚本 ======="

# ---------- 1. 收集信息 ----------
read -rp "GitHub 用户名: " GH_USER
read -rp "仓库名（例如 shifit）: " GH_REPO
echo "认证方式："
echo "  1) HTTPS（推荐，密码处填 Personal Access Token）"
echo "  2) SSH（已在 GitHub 配置 SSH key）"
read -rp "选择 [1/2]: " AUTH

if [ "$AUTH" = "2" ]; then
  REMOTE="git@github.com:${GH_USER}/${GH_REPO}.git"
else
  REMOTE="https://github.com/${GH_USER}/${GH_REPO}.git"
fi

# ---------- 2. 初始化或复用仓库 ----------
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "[OK] 检测到已有 Git 仓库"
else
  echo "[OK] 初始化新仓库"
  git init
fi

# ---------- 3. 配置提交身份（仅本仓库） ----------
read -rp "Git 昵称（回车默认 shifit-user）: " GIT_NAME
GIT_NAME=${GIT_NAME:-shifit-user}
read -rp "Git 邮箱: " GIT_EMAIL
git config user.name "$GIT_NAME"
git config user.email "$GIT_EMAIL"

# ---------- 4. 设置远程地址 ----------
if git remote get-url origin >/dev/null 2>&1; then
  echo "[OK] 更新已有 origin"
  git remote set-url origin "$REMOTE"
else
  git remote add origin "$REMOTE"
fi

# ---------- 5. 提交改动 ----------
git add -A
if git diff --cached --quiet; then
  echo "[OK] 没有新改动需要提交"
else
  read -rp "提交信息（回车默认 Update 食Fit）: " MSG
  MSG=${MSG:-"Update 食Fit"}
  git commit -m "$MSG"
fi

# ---------- 6. 推送 ----------
git branch -M main
echo "[OK] 正在推送到 $REMOTE ..."
git push -u origin main
echo "======= 完成！======="
