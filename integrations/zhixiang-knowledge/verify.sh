#!/bin/sh
# 连通性测试：验证知享地址可达且 API Key 有效。
#
# 提交一个探针任务并立即取消 —— 拿到 202 就说明鉴权通过，不需要等待
# RAG 生成完成，也不消耗一次完整问答。
#
# 退出码 0 表示连接正常；非 0 时 stdout/stderr 的内容会展示给用户。

set -eu

BASE="${ZHIXIANG_BASE_URL:-https://wiki.metafusion.cn}"
KEY="${ZHIXIANG_API_KEY:-}"

if [ -z "$KEY" ]; then
  echo "未配置 API Key"
  exit 1
fi

HEALTH=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' \
  "$BASE/health" 2>/dev/null || echo "000")
if [ "$HEALTH" = "000" ]; then
  echo "无法连接服务地址 $BASE"
  exit 1
fi

RESPONSE=$(curl -sS --max-time 20 -w '\n%{http_code}' -X POST \
  "$BASE/api/cli/v1/chat/message" \
  -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: application/json' \
  -d '{"message":"ping"}' 2>/dev/null || true)

CODE=$(printf '%s' "$RESPONSE" | tail -n 1)
BODY=$(printf '%s' "$RESPONSE" | sed '$d')

case "$CODE" in
  202|200)
    TASK_ID=$(printf '%s' "$BODY" | sed -n 's/.*"task_id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
    if [ -n "$TASK_ID" ]; then
      curl -sS --max-time 10 -o /dev/null -X POST \
        "$BASE/api/cli/v1/chat/task/$TASK_ID/cancel" \
        -H "Authorization: Bearer $KEY" 2>/dev/null || true
    fi
    echo "连接正常"
    exit 0
    ;;
  401)
    echo "API Key 无效"
    exit 1
    ;;
  403)
    echo "API Key 缺少问答（qa）权限"
    exit 1
    ;;
  *)
    echo "服务返回 HTTP $CODE"
    exit 1
    ;;
esac
