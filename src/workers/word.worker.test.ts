import { afterEach, describe, expect, it, vi } from 'vitest';

const convertWord = vi.fn();
vi.mock('../lib/office/wordCodec', () => ({
  convertWord: (...args: unknown[]) => convertWord(...args),
}));

afterEach(() => {
  convertWord.mockReset();
});

describe('the Word worker', () => {
  it('answers the bytes it is given with what the codec says', async () => {
    convertWord.mockResolvedValue({ ok: false, code: 'damaged' });
    const posted: unknown[] = [];
    const scope = globalThis as unknown as Record<string, unknown>;
    const original = scope.postMessage;
    scope.postMessage = (message: unknown) => posted.push(message);
    await import('./word.worker');
    const bytes = new Uint8Array([1]);
    globalThis.dispatchEvent(new MessageEvent('message', { data: bytes }));
    await vi.waitFor(() => {
      expect(posted).toEqual([{ ok: false, code: 'damaged' }]);
    });
    expect(convertWord).toHaveBeenCalledWith(bytes);
    scope.postMessage = original;
  });
});
