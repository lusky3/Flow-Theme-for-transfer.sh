import { describe, it, expect, vi, afterEach } from 'vitest';
import { saveBlob } from './saveBlob';

describe('saveBlob', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('downloads an opaque blob under the file name and revokes the URL later', () => {
    vi.useFakeTimers();
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    const clicks: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicks.push(this);
    });
    saveBlob(new Blob(['<svg onload=alert(1)>'], { type: 'image/svg+xml' }), 'a b.svg');
    expect(clicks[0]?.download).toBe('a b.svg');
    const made = (create.mock.calls[0] as unknown as [Blob])[0];
    expect(made.type).toBe('application/octet-stream');
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });
});
