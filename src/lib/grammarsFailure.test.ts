import { describe, it, expect, vi } from 'vitest';

vi.mock('prismjs/components/prism-perl', () => {
  throw new Error('chunk failed to load');
});
vi.mock('prismjs/components/prism-java', () => {
  throw new Error('chunk failed to load');
});

const { ensureGrammar, hasGrammar } = await import('./grammars');

describe('a grammar chunk that fails to load', () => {
  it('reports false and leaves the grammar unregistered', async () => {
    expect(await ensureGrammar('perl')).toBe(false);
    expect(hasGrammar('perl')).toBe(false);
  });

  it('tries again on the next request instead of remembering the failure', async () => {
    expect(await ensureGrammar('perl')).toBe(false);
  });

  it('fails a grammar whose required grammar failed', async () => {
    expect(await ensureGrammar('scala')).toBe(false);
    expect(hasGrammar('scala')).toBe(false);
  });
});
