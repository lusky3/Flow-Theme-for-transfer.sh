import { describe, it, expect } from 'vitest';
import { Prism } from 'prism-react-renderer';
import { ensureGrammar, hasGrammar, languageForFile } from './grammars';

const LOADED = [
  'ruby',
  'java',
  'csharp',
  'php',
  'scala',
  'bash',
  'powershell',
  'scss',
  'less',
  'toml',
  'docker',
  'makefile',
  'diff',
  'ini',
  'lua',
  'perl',
  'r',
];

describe('on-demand grammars', () => {
  it.each(LOADED)('loads %s and it can colour', async (language) => {
    expect(await ensureGrammar(language)).toBe(true);
    expect(hasGrammar(language)).toBe(true);
    const grammar = Prism.languages[language];
    const tokens = Prism.tokenize('FROM a\n# c\nx = 1 # y\n"s"\n+ added\n- gone', grammar);
    expect(tokens.some((t) => typeof t !== 'string')).toBe(true);
  });

  it('loads a grammar that extends another one after it', async () => {
    expect(await ensureGrammar('scala')).toBe(true);
    expect(await ensureGrammar('php')).toBe(true);
    expect(hasGrammar('java')).toBe(true);
    expect(hasGrammar('markup-templating')).toBe(true);
  });

  it('shares one load between callers', async () => {
    const [a, b] = await Promise.all([ensureGrammar('lua'), ensureGrammar('lua')]);
    expect([a, b]).toEqual([true, true]);
  });

  it('says no for a grammar that does not exist, and yes for a bundled one', async () => {
    expect(await ensureGrammar('klingon')).toBe(false);
    expect(await ensureGrammar('python')).toBe(true);
  });
});

describe('languageForFile', () => {
  it.each([
    ['run.sh', 'bash'],
    ['.bashrc', 'bash'],
    ['x.rb', 'ruby'],
    ['Gemfile', 'ruby'],
    ['x.diff', 'diff'],
    ['x.patch', 'diff'],
    ['a.ini', 'ini'],
    ['.env', 'ini'],
    ['a.lua', 'lua'],
    ['a.pl', 'perl'],
    ['a.r', 'r'],
    ['Dockerfile', 'docker'],
    ['Makefile', 'makefile'],
    ['a.jsonl', 'json'],
    ['a.ipynb', 'json'],
    ['a.qqq', 'text'],
    ['readme', 'text'],
  ])('%s is %s', (name, language) => {
    expect(languageForFile(name)).toBe(language);
  });
});
