import { afterEach, describe, expect, it, vi } from 'vitest';

const readSheetFile = vi.fn();
vi.mock('../lib/office/sheetCodec', () => ({
  readSheetFile: (...args: unknown[]) => readSheetFile(...args),
}));

afterEach(() => {
  readSheetFile.mockReset();
});

describe('the Excel worker', () => {
  it('answers the bytes it is given with what the codec says', async () => {
    readSheetFile.mockResolvedValue({ ok: false, code: 'damaged' });
    const posted: unknown[] = [];
    const scope = globalThis as unknown as Record<string, unknown>;
    const original = scope.postMessage;
    scope.postMessage = (message: unknown) => posted.push(message);
    await import('./sheet.worker');
    const bytes = new Uint8Array([1]);
    globalThis.dispatchEvent(new MessageEvent('message', { data: bytes }));
    await vi.waitFor(() => {
      expect(posted).toEqual([{ ok: false, code: 'damaged' }]);
    });
    expect(readSheetFile).toHaveBeenCalledWith(bytes);
    scope.postMessage = original;
  });
});
