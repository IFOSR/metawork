#!/bin/sh
# 知享知识库问答：提交异步检索任务并轮询到完成。
#
# 输出格式（第一行是状态标记，其后是服务端原始 JSON）：
#
#   STATUS: ok        检索命中，原始 JSON 的 result.paragraphs 里有内容
#   STATUS: no_match  知识库无相关内容（原始 JSON 里的段落是兜底话术）
#   STATUS: error:<原因>
#
# 脚本**不解析** JSON：原始响应直接透传，由模型读取并组织答案。
# 这样脚本没有 JSON 提取缺陷（段落内容里的引号、方括号、换行都不会被破坏），
# 也避免各平台的 JSON 工具依赖。
#
# 退出码恒为 0：检索不到内容不是脚本错误，模型需要据实转述而不是报错。

set -eu

BASE="${ZHIXIANG_BASE_URL:-https://wiki.metafusion.cn}"
KEY="${ZHIXIANG_API_KEY:-}"
POLL_LIMIT="${ZHIXIANG_POLL_LIMIT:-40}"
POLL_INTERVAL="${ZHIXIANG_POLL_INTERVAL:-3}"

if [ -z "$KEY" ]; then
  printf 'STATUS: error:missing_api_key\n'
  exit 0
fi

QUESTION="${1:-}"
if [ -z "$QUESTION" ]; then
  printf 'STATUS: error:empty_question\n'
  exit 0
fi

# 把问题压成单行并转义 JSON 字符串里的反斜杠与双引号。
# 逐字节处理，中文等多字节字符原样保留。
FLAT=$(printf '%s' "$QUESTION" | tr '\n' ' ')
ESCAPED=$(printf '%s' "$FLAT" | sed 's/\\/\\\\/g; s/"/\\"/g')
BODY=$(printf '{"message":"%s"}' "$ESCAPED")

SUBMIT=$(curl -sS --max-time 30 -X POST "$BASE/api/cli/v1/chat/message" \
  -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: application/json' \
  -d "$BODY" 2>/dev/null || true)

TASK_ID=$(printf '%s' "$SUBMIT" | sed -n 's/.*"task_id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
if [ -z "$TASK_ID" ]; then
  printf 'STATUS: error:submit_failed\n'
  exit 0
fi

i=0
while [ "$i" -lt "$POLL_LIMIT" ]; do
  RESULT=$(curl -sS --max-time 30 \
    "$BASE/api/cli/v1/chat/task/$TASK_ID" \
    -H "Authorization: Bearer $KEY" 2>/dev/null || true)

  if [ -z "$RESULT" ]; then
    i=$((i + 1))
    sleep "$POLL_INTERVAL"
    continue
  fi

  case "$RESULT" in
    *'"status":"success"'*)
      # 兜底话术识别：知享在检索无命中时返回「未找到」「没能识别」「乱码」
      # 一类措辞，且措辞不稳定。这类响应不是答案，必须标记为 no_match。
      case "$RESULT" in
        *未找到*|*没能识别*|*无法识别*|*乱码*|*未能识别*|*无法正常识别*)
          printf 'STATUS: no_match\n'
          ;;
        *)
          printf 'STATUS: ok\n'
          ;;
      esac
      printf '%s\n' "$RESULT"
      exit 0
      ;;
    *'"status":"failed"'*|*'"status":"error"'*|*'"status":"cancelled"'*)
      printf 'STATUS: error:task_failed\n'
      printf '%s\n' "$RESULT"
      exit 0
      ;;
  esac

  i=$((i + 1))
  sleep "$POLL_INTERVAL"
done

printf 'STATUS: error:timeout\n'
exit 0
