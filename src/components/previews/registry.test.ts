import { describe, it, expect } from 'vitest';
import { MAX_TEXT_PREVIEW_BYTES } from '../../lib/preview';
import { VIEWERS, isMultiRequest, overCap, viewerFor } from './registry';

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

  it('marks the players as needing more than one request', () => {
    expect(isMultiRequest('video')).toBe(true);
    expect(isMultiRequest('audio')).toBe(true);
    expect(isMultiRequest('image')).toBe(false);
    expect(isMultiRequest('code')).toBe(false);
    expect(isMultiRequest('generic')).toBe(false);
  });
});
