import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { sha256Hex, sha256HexAsync } from '../../web/src/utils/sha256.js';

function nativeHex(bytes: Uint8Array): string {
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

describe('sha256 fallback', () => {
  it('matches the native digest for the standard vectors', () => {
    expect(sha256Hex(new Uint8Array([]))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it.each([
    ['empty', new Uint8Array([])],
    ['ascii', new TextEncoder().encode('abc')],
    ['utf8', new TextEncoder().encode('知享知识库 · 元聚变')],
    ['all-bytes', new Uint8Array(256).map((_, index) => index)],
    ['large', new Uint8Array(100_000).map((_, index) => (index * 7) % 256)],
    // Padding boundaries: 55/56/63/64/65/119/120 bytes.
    ...[55, 56, 63, 64, 65, 119, 120].map(length =>
      [`pad-${length}`, new Uint8Array(length).map((_, index) => index % 251)] as const),
  ])('matches the native digest for %s', (_label, bytes) => {
    expect(sha256Hex(bytes)).toBe(nativeHex(bytes));
  });

  it('matches the native digest through the async wrapper', async () => {
    const bytes = new Uint8Array(4096).map((_, index) => (index * 13) % 256);
    expect(await sha256HexAsync(bytes)).toBe(nativeHex(bytes));
  });
});
