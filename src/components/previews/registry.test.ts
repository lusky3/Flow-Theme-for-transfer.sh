import { describe, it, expect } from 'vitest';
import { MAX_PDF_PREVIEW_BYTES, MAX_TEXT_PREVIEW_BYTES } from '../../lib/preview';
import { VIEWERS, isMultiRequest, overCap, previewCap, viewerFor } from './registry';

describe('viewer registry', () => {
  it('has a viewer that loads for every kind but generic', async () => {
    for (const spec of Object.values(VIEWERS)) {
      const mod = await spec.load();
      expect(typeof mod.default).toBe('function');
    }
    expect(viewerFor('generic')).toBeNull();
  });

  it('caps text, not media', () => {
    expect(overCap('code', MAX_TEXT_PREVIEW_BYTES)).toBe(false);
    expect(overCap('code', MAX_TEXT_PREVIEW_BYTES + 1)).toBe(true);
    expect(overCap('markdown', MAX_TEXT_PREVIEW_BYTES + 1)).toBe(true);
    expect(overCap('video', 10 ** 12)).toBe(false);
    expect(overCap('generic', 10 ** 12)).toBe(false);
  });

  it('caps a PDF at 25 MB and names the cap', () => {
    expect(MAX_PDF_PREVIEW_BYTES).toBe(25 * 1024 * 1024);
    expect(previewCap('pdf')).toBe(MAX_PDF_PREVIEW_BYTES);
    expect(overCap('pdf', MAX_PDF_PREVIEW_BYTES)).toBe(false);
    expect(overCap('pdf', MAX_PDF_PREVIEW_BYTES + 1)).toBe(true);
    expect(previewCap('video')).toBeNull();
  });

  it('marks the players as needing more than one request', () => {
    expect(isMultiRequest('video')).toBe(true);
    expect(isMultiRequest('audio')).toBe(true);
    expect(isMultiRequest('image')).toBe(false);
    expect(isMultiRequest('code')).toBe(false);
    expect(isMultiRequest('pdf')).toBe(false);
    expect(isMultiRequest('generic')).toBe(false);
  });
});
