#!/usr/bin/env bash
# 取最新数据 → 写入这次的改动 → 重新生成网页 → 检查 → 保存。
# 好几条同时到的时候，后到的会在最新数据上重新做一遍，谁都不会被覆盖。
set -uo pipefail
MODE="$1"
git config user.name "看板自动更新"
git config user.email "github-actions[bot]@users.noreply.github.com"
for i in $(seq 1 25); do
  git fetch -q origin main && git reset -q --hard origin/main || { sleep 3; continue; }
  if [ "$MODE" = event ]; then
    python3 scripts/update.py event || exit 1
  elif [ "$MODE" = wms ]; then
    python3 scripts/update.py wms || WMS_FAILED=1
  fi
  python3 scripts/update.py build || exit 1
  if [ "$MODE" = wms ]; then node scripts/check.mjs --notify || exit 1; else node scripts/check.mjs || exit 1; fi
  git add -A data index.html
  if git diff --cached --quiet; then echo "没有变化"; echo "changed=0" >> "${GITHUB_OUTPUT:-/dev/null}"; exit "${WMS_FAILED:-0}"; fi
  git commit -q -m "自动更新：$([ "$MODE" = event ] && echo 评定或状态 || echo WMS 对账)"
  if git push -q origin HEAD:main; then echo "已保存"; echo "changed=1" >> "${GITHUB_OUTPUT:-/dev/null}"; exit "${WMS_FAILED:-0}"; fi
  sleep $(( (RANDOM % 5) + 1 ))
done
echo "多次重试仍没有保存成功"; exit 1
