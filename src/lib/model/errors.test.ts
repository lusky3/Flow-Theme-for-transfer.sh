import { describe, expect, it } from 'vitest';
import { ModelError, failureOf, modelReason, type ModelFailure } from './errors';

describe('modelReason', () => {
  it.each([
    ['empty', /no triangles/],
    ['too-complex', /more memory or more parts/],
    ['picture', /picture in the model/],
    ['timeout', /took too long/],
    ['unsupported', /cannot show this kind/],
    ['unavailable', /could not be loaded/],
    ['no-webgl', /WebGL is not available/],
    ['context-lost', /stopped the 3D graphics/],
    ['damaged', /damaged or is not a 3D model/],
  ] as [ModelFailure, RegExp][])('says why for %s', (code, words) => {
    expect(modelReason(code)).toMatch(words);
  });
});

describe('failureOf', () => {
  it('keeps the reason of a model error', () => {
    const error = new ModelError('too-large');
    expect(failureOf(error)).toBe(error);
  });

  it('keeps the worker reasons that the page can tell apart, and calls anything else damaged', () => {
    for (const code of ['timeout', 'unsupported', 'unavailable']) {
      expect(failureOf(Object.assign(new Error('x'), { code })).code).toBe(code);
    }
    expect(failureOf(Object.assign(new Error('x'), { code: 'password' })).code).toBe('damaged');
    expect(failureOf(new Error('boom')).code).toBe('damaged');
    expect(failureOf('text').code).toBe('damaged');
  });
});
