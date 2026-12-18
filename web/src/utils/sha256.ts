// SHA-256 的纯 JS 实现，作为 `crypto.subtle` 的降级路径。
//
// `crypto.subtle` 和 `crypto.randomUUID` 一样，**只在安全上下文**（HTTPS 或
// localhost）可用。通过局域网 IP 以明文 HTTP 访问实例时它整个是
// undefined，于是会话基线的完整性校验抛
// `TypeError: Cannot read properties of undefined (reading 'digest')`，
// 基线加载失败 → 增量补丁因没有 cursor 全部被判 reset → 前端永远收不到
// 实时更新（只有刷新页面靠 HTTP 拉取才看得到）。
//
// 这里提供等价的纯 JS 实现，保留完整性校验本身，不削弱协议。

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/** 计算 SHA-256 并返回小写十六进制摘要。 */
export function sha256Hex(message: Uint8Array): string {
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const byteLength = message.length;
  const bitLength = byteLength * 8;
  // 末尾留 1 字节 0x80 + 8 字节长度，并补齐到 64 字节块。
  // 块数 = ceil((byteLength + 9) / 64)；写成 ((byteLength + 8) >> 6) + 1，
  // 这样 byteLength + 9 恰好等于块边界时（55/119/183…）不会多出一整块。
  const paddedLength = (((byteLength + 8) >> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(message);
  padded[byteLength] = 0x80;
  const view = new DataView(padded.buffer);
  // 长度以 64 位大端写入；低 32 位在前，高 32 位在后。
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const x = w[i - 15]!;
      const y = w[i - 2]!;
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h[0]!;
    let b = h[1]!;
    let c = h[2]!;
    let d = h[3]!;
    let e = h[4]!;
    let f = h[5]!;
    let g = h[6]!;
    let hh = h[7]!;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0;
    h[5] = (h[5]! + f) >>> 0;
    h[6] = (h[6]! + g) >>> 0;
    h[7] = (h[7]! + hh) >>> 0;
  }

  let hex = '';
  for (const word of h) {
    hex += word.toString(16).padStart(8, '0');
  }
  return hex;
}

/**
 * 计算 SHA-256 摘要，原生实现优先。
 *
 * `crypto.subtle` 只在安全上下文可用；缺失时退回纯 JS 实现，完整性校验
 * 本身不变。
 */
export async function sha256HexAsync(message: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && typeof crypto.subtle?.digest === 'function') {
    // 复制到自有 ArrayBuffer：`crypto.subtle.digest` 的 BufferSource 不接受
    // 可能是 SharedArrayBuffer 的视图。
    const buffer = new ArrayBuffer(message.byteLength);
    new Uint8Array(buffer).set(message);
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }
  return sha256Hex(message);
}
