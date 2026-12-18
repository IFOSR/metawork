// 会话与请求标识的生成。
//
// `crypto.randomUUID()` 只在**安全上下文**（HTTPS 或 localhost）可用。
// 通过局域网 IP 以明文 HTTP 访问实例时（http://192.168.x.x:8788），
// `crypto` 对象不提供该方法，直接调用会抛
// `TypeError: crypto.randomUUID is not a function`，把会话视图整个打黑。
//
// `crypto.getRandomValues()` 在任何上下文都可用，所以这里用它在缺少
// `randomUUID` 时拼出合规的 UUID v4。

import { v4 as uuidv4 } from 'uuid';

/** 浏览器是否提供原生 `crypto.randomUUID`。 */
const hasNativeRandomUuid = typeof crypto !== 'undefined'
  && typeof crypto.randomUUID === 'function';

/**
 * 生成一个 UUID v4。
 *
 * 原生实现优先；缺失时用 `getRandomValues` 拼装同样的 v4 格式。
 */
export function randomUuid(): string {
  if (hasNativeRandomUuid) {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  // RFC 4122 §4.4：版本位固定为 4，变体位固定为 10。
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0'));
  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10, 16).join(''),
  ].join('-');
}

/** `uuid` 包的 v4 与本模块行为一致（内部同样走 getRandomValues）。 */
export { uuidv4 };
