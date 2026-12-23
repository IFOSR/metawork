---
name: zhixiang-knowledge
description: 知享企业知识库问答。检索公司内部已入库的文档、规章制度、产品资料、业务规范时使用。当用户询问"公司的XX规定是什么"、"内部资料怎么说"、"知识库里有没有关于XX的文档"时使用本技能。
metadata:
  requires:
    bins: ["curl"]
  verify:
    command: sh verify.sh
  credentials:
    - envVar: ZHIXIANG_API_KEY
      credential: zhixiang
    - envVar: ZHIXIANG_BASE_URL
      value: https://wiki.metafusion.cn
---

# 知享知识库问答

通过知享（zhixiang）企业知识库检索公司内部文档。

**CRITICAL — 首次使用前先确认 `ZHIXIANG_API_KEY` 已配置。** 未配置时脚本会输出
`STATUS: error:missing_api_key`，此时应告知用户去 MetaWork 设置页的
「技能」区块填写知享 API Key，不要尝试用其他方式绕过。

## 用法

```bash
sh <本目录>/ask.sh "要检索的问题"
```

问题写成自包含的完整句子。脚本会阻塞到检索完成并输出一行 JSON。

## 输出契约

脚本输出**两段**：第一行是状态标记，其后是知享服务端的原始 JSON。

> ⚠️ 这两段是**脚本的输出**，不是你的交付格式。你的最终回答必须按 MetaWork
> 的完成协议交付：先写给用户看的简短正文，再写**恰好一个**完成标记
> （`<!-- metaclaw:completion:v4 -->` 单独一行，紧跟严格 JSON 到结尾）。
> 段落、表格、标题都可以写在正文里，但**正文末尾必须带完成标记**——
> 缺标记会被判为交付不合规（completion marker is missing），任务无法验收。
> 脚本原始 JSON 是你的输入素材，不要把它当作最终输出原样交付。

命中：

```
STATUS: ok
{"task_id":"…","status":"success","result":{"paragraphs":[{"title":"概述","content":"…"}]}}
```

未命中（知识库里没有相关内容）：

```
STATUS: no_match
{"task_id":"…","status":"success","result":{"paragraphs":[{"content":"在本次检索到的资料中未找到…"}]}}
```

失败（服务不可达、Key 无效、超时）：

```
STATUS: error:<原因>
```

**原始 JSON 不做改写。** 段落内容里的引号、方括号、换行都完整保留，
由你读取 `result.paragraphs[].content` 组织答案。

## 硬性约束

1. **这是企业内部知识库接口，不是公网检索。** 不要调用 `web_search` /
   `web_fetch` —— 那是公网通道，与本技能无关，也查不到公司内部资料。
2. **`STATUS: no_match` 表示知识库里没有相关内容。** 此时应明确告诉用户
   "知识库中未找到相关内容"，并建议补充文档名或关键词。**绝不能**用自己的
   通用知识冒充检索结果作答。
3. **返回内容可能包含兜底话术**（例如"未能识别出你输入的内容"、"存在乱码"
   一类的措辞）。脚本会把这类响应标记为 `no_match`。即便脚本误判，你也要
   识别出这类措辞并按未命中处理。
4. **返回结果不带引用出处。** 知享的 CLI 接口只返回段落文本，没有
   document_id、文件名或段落定位。**不要编造出处**，不要说"根据《XX
   制度》第 3 条"这类你无法核实的话。只陈述返回的段落内容，并说明来源是
   企业知识库。
5. **一次只问一个问题。** 多个独立问题分多次调用，不要拼接成一个长问句
   —— 知享对长句的处理不稳定。

## 典型场景

- "公司的年假制度是怎样的" → 直接检索
- "帮我查一下知识库里的产品报价单" → 先检索，命中则给出段落并说明是知识库内容
- "你们公司主营业务是什么" → 知识库没这类文档，返回 `no_match`，如实说明
