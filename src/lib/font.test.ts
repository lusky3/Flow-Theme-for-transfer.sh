import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FontError,
  MAX_SAMPLE_CHARS,
  fontReason,
  limitSample,
  loadFont,
  randomFamily,
} from './font';

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'fonts');
});

describe('randomFamily', () => {
  it('is a safe name that differs every time', () => {
    const a = randomFamily();
    expect(a).toMatch(/^flow-preview-[0-9a-f]{24}$/);
    expect(randomFamily()).not.toBe(a);
  });
});

describe('limitSample', () => {
  it('keeps short text and cuts long text, never inside a surrogate pair', () => {
    expect(limitSample('abc')).toBe('abc');
    expect(limitSample('a'.repeat(300))).toHaveLength(MAX_SAMPLE_CHARS);
    const cut = limitSample('a'.repeat(MAX_SAMPLE_CHARS - 1) + '😀😀');
    expect(cut).toBe('a'.repeat(MAX_SAMPLE_CHARS - 1));
  });
});

describe('fontReason', () => {
  it('names the cause', () => {
    expect(fontReason('unsupported')).toMatch(/cannot show fonts/);
    expect(fontReason('damaged')).toMatch(/could not read this font/);
  });
});

describe('loadFont', () => {
  it('adds the font to the page once it has loaded, and removes it on release', async () => {
    const added: unknown[] = [];
    const removed: unknown[] = [];
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: (f: unknown) => added.push(f), delete: (f: unknown) => removed.push(f) },
    });
    const made: Array<{ family: string; source: unknown }> = [];
    class Face {
      constructor(
        readonly family: string,
        readonly source: unknown
      ) {
        made.push(this);
      }
      load() {
        return Promise.resolve(this);
      }
    }
    vi.stubGlobal('FontFace', Face);
    const bytes = new Uint8Array([1, 2, 3]);
    const font = await loadFont(bytes, 'flow-preview-x');
    expect(made).toHaveLength(1);
    expect(made[0].family).toBe('flow-preview-x');
    expect(made[0].source).toBe(bytes);
    expect(added).toEqual([made[0]]);
    font.release();
    expect(removed).toEqual([made[0]]);
  });

  it('adds nothing when the browser rejects the font', async () => {
    const added: unknown[] = [];
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: (f: unknown) => added.push(f), delete: () => {} },
    });
    vi.stubGlobal(
      'FontFace',
      class {
        load() {
          return Promise.reject(new Error('bad'));
        }
      }
    );
    await expect(loadFont(new Uint8Array(1), 'f')).rejects.toMatchObject({ code: 'damaged' });
    expect(added).toEqual([]);
  });

  it('says so when the browser has no font loading', async () => {
    vi.stubGlobal('FontFace', undefined);
    const error = await loadFont(new Uint8Array(1), 'f').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FontError);
    expect(error).toMatchObject({ code: 'unsupported' });
  });
});
