import { describe, it, expect } from 'vitest';
import { MAX_PDF_PREVIEW_BYTES, MAX_TEXT_PREVIEW_BYTES } from '../../lib/preview';
import {
  VIEWERS,
  isMultiRequest,
  overCap,
  overLimitedCap,
  previewCap,
  viewerFor,
} from './registry';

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

  it('lists a large archive when it has no download limit, and a small one when it has', () => {
    expect(previewCap('archive')).toBeNull();
    expect(overCap('archive', 10 ** 12)).toBe(false);
    expect(overLimitedCap('archive', 25 * 1024 * 1024)).toBe(false);
    expect(overLimitedCap('archive', 25 * 1024 * 1024 + 1)).toBe(true);
    expect(overLimitedCap('archive', Number.NaN)).toBe(true);
    expect(overLimitedCap('pdf', 10 ** 12)).toBe(false);
    expect(isMultiRequest('archive')).toBe(false);
  });

  it('caps a photo at 30 MB, read with one GET', () => {
    expect(previewCap('photo')).toBe(30 * 1024 * 1024);
    expect(overCap('photo', 30 * 1024 * 1024 + 1)).toBe(true);
    expect(isMultiRequest('photo')).toBe(false);
  });

  it('caps a Word or Excel file at 10 MB, read with one GET', () => {
    for (const kind of ['word', 'sheet'] as const) {
      expect(previewCap(kind)).toBe(10 * 1024 * 1024);
      expect(overCap(kind, 10 * 1024 * 1024)).toBe(false);
      expect(overCap(kind, 10 * 1024 * 1024 + 1)).toBe(true);
      expect(isMultiRequest(kind)).toBe(false);
    }
  });

  it('caps a font at 10 MB and a 3D model at 25 MB, each read with one GET', () => {
    expect(previewCap('font')).toBe(10 * 1024 * 1024);
    expect(overCap('font', 10 * 1024 * 1024 + 1)).toBe(true);
    expect(previewCap('model')).toBe(25 * 1024 * 1024);
    expect(overCap('model', 25 * 1024 * 1024)).toBe(false);
    expect(overCap('model', 25 * 1024 * 1024 + 1)).toBe(true);
    expect(isMultiRequest('font')).toBe(false);
    expect(isMultiRequest('model')).toBe(false);
    expect(overLimitedCap('model', 10 ** 12)).toBe(false);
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
