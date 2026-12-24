import {
  ROUTING_CAPABILITY_IDS,
  type RoutingCapabilityId,
} from './types.js';

/**
 * Text patterns that map a sentence to the routing capability it describes.
 *
 * These patterns are the single source of truth for "what kind of work does
 * this sentence name": the Executor capability manual uses them to publish a
 * role's 适合任务 section, and skill-aware routing uses them to match a
 * Subtask goal against the capabilities a role's declared use cases imply.
 */
export const ROUTING_CAPABILITY_SEMANTIC_PATTERNS: Readonly<
  Record<RoutingCapabilityId, readonly RegExp[]>
> = {
  'current-web-research': [
    /\b(?:browse|public web|research|search|source verification|web)\b/iu,
    // 「公开网络」与「公共网络」都收：用户写职责时两者混用，漏掉任何一个
    // 都会让角色自述的调研能力在排序与手册发布里静默消失。
    /(?:公共网络|公开网络|来源核验|搜索|检索|研究)/u,
  ],
  'image-editing': [
    /\bimage edit(?:ing)?\b/iu,
    /(?:图片编辑)/u,
  ],
  'image-generation': [
    /\bimage generation\b/iu,
    /(?:图片生成)/u,
  ],
  'document-processing': [
    /\b(?:document|office|docx|pdf|spreadsheet|presentation)\b/iu,
    /(?:文档|附件|文件|表格|演示文稿|合同|报告)/u,
  ],
  'workspace-engineering': [
    /\b(?:code|coding|engineering|implementation|monorepo|refactor|repository|test|typescript)\b/iu,
    /(?:代码|仓库|工程|实现|重构|测试)/u,
  ],
};

/**
 * Infers the routing capabilities a sentence names.
 *
 * A sentence that names no capability infers none: the caller decides whether
 * an empty result means "unconstrained" or "no match".
 */
export function inferRoutingCapabilitiesFromText(value: string): RoutingCapabilityId[] {
  const normalized = value.trim().toLocaleLowerCase().replace(/\s+/gu, ' ');
  if (!normalized) return [];
  return ROUTING_CAPABILITY_IDS.filter(capabilityId => (
    ROUTING_CAPABILITY_SEMANTIC_PATTERNS[capabilityId]
      .some(pattern => pattern.test(normalized))
  ));
}
