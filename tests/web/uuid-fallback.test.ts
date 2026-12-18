import { describe, expect, it, vi } from 'vitest';
import { randomUuid } from '../../web/src/utils/uuid.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

describe('randomUuid', () => {
  it('produces a v4 UUID', () => {
    expect(randomUuid()).toMatch(UUID_V4);
  });

  it('produces distinct values', () => {
    const values = new Set(Array.from({ length: 200 }, () => randomUuid()));
    expect(values.size).toBe(200);
  });

  it('falls back to getRandomValues when crypto.randomUUID is unavailable', async () => {
    // A plain-HTTP origin on a LAN address is not a secure context, so the
    // browser does not expose crypto.randomUUID. Reproduce that by removing
    // the method before the module captures its capability.
    const original = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
    const hadOwn = Object.prototype.hasOwnProperty.call(globalThis.crypto, 'randomUUID');
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: undefined,
    });
    try {
      vi.resetModules();
      const module = await import('../../web/src/utils/uuid.js');
      const value = module.randomUuid();
      expect(value).toMatch(UUID_V4);
      expect(typeof crypto.getRandomValues).toBe('function');
    } finally {
      if (hadOwn && original) {
        Object.defineProperty(globalThis.crypto, 'randomUUID', original);
      } else {
        delete (globalThis.crypto as unknown as Record<string, unknown>).randomUUID;
      }
      vi.resetModules();
    }
  });
});
