import { Prism } from 'prism-react-renderer';
import { getExtension } from './preview';

/**
 * prism-react-renderer bundles only a few grammars. The rest come from
 * `prismjs` and are loaded on demand, one chunk per grammar, so a page that
 * shows no source never pays for them. Each grammar file registers itself on
 * a global `Prism`, so that global points at the renderer's instance first.
 */
type GrammarHost = typeof globalThis & { Prism?: typeof Prism };
(globalThis as GrammarHost).Prism ??= Prism;

const LOADERS = new Map<string, () => Promise<unknown>>(
  Object.entries({
    ruby: () => import('prismjs/components/prism-ruby'),
    java: () => import('prismjs/components/prism-java'),
    csharp: () => import('prismjs/components/prism-csharp'),
    'markup-templating': () => import('prismjs/components/prism-markup-templating'),
    php: () => import('prismjs/components/prism-php'),
    scala: () => import('prismjs/components/prism-scala'),
    bash: () => import('prismjs/components/prism-bash'),
    powershell: () => import('prismjs/components/prism-powershell'),
    scss: () => import('prismjs/components/prism-scss'),
    less: () => import('prismjs/components/prism-less'),
    toml: () => import('prismjs/components/prism-toml'),
    docker: () => import('prismjs/components/prism-docker'),
    makefile: () => import('prismjs/components/prism-makefile'),
    diff: () => import('prismjs/components/prism-diff'),
    ini: () => import('prismjs/components/prism-ini'),
    lua: () => import('prismjs/components/prism-lua'),
    perl: () => import('prismjs/components/prism-perl'),
    r: () => import('prismjs/components/prism-r'),
  })
);

/**
 * Grammars a grammar extends, which must be registered first. The ones the
 * renderer already bundles (clike, css, markup) are not listed.
 */
const REQUIRES = new Map([
  ['php', 'markup-templating'],
  ['scala', 'java'],
]);

const pending = new Map<string, Promise<boolean>>();

async function load(language: string): Promise<boolean> {
  const required = REQUIRES.get(language);
  if (required && !(await ensureGrammar(required))) return false;
  try {
    await LOADERS.get(language)?.();
    return Boolean(Prism.languages[language]);
  } catch {
    return false;
  }
}

/** Resolves true once the grammar is registered, false when it is unknown or its chunk failed to load. */
export function ensureGrammar(language: string): Promise<boolean> {
  if (Prism.languages[language]) return Promise.resolve(true);
  if (!LOADERS.has(language)) return Promise.resolve(false);
  let promise = pending.get(language);
  if (!promise) {
    promise = load(language).then((ok) => {
      // A failed chunk can be tried again on the next file.
      if (!ok) pending.delete(language);
      return ok;
    });
    pending.set(language, promise);
  }
  return promise;
}

/** True when the grammar is registered and can colour source right now. */
export function hasGrammar(language: string): boolean {
  return Boolean(Prism.languages[language]);
}

const LANGUAGES = new Map<string, string>(
  Object.entries({
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    jsx: 'jsx',
    ts: 'typescript',
    mts: 'typescript',
    cts: 'typescript',
    tsx: 'tsx',
    py: 'python',
    pyw: 'python',
    pyi: 'python',
    rb: 'ruby',
    gemfile: 'ruby',
    rakefile: 'ruby',
    podfile: 'ruby',
    brewfile: 'ruby',
    vagrantfile: 'ruby',
    go: 'go',
    rs: 'rust',
    java: 'java',
    gradle: 'java',
    groovy: 'java',
    c: 'c',
    cpp: 'cpp',
    cc: 'cpp',
    cxx: 'cpp',
    h: 'c',
    hpp: 'cpp',
    hh: 'cpp',
    hxx: 'cpp',
    cs: 'csharp',
    php: 'php',
    swift: 'swift',
    kt: 'kotlin',
    kts: 'kotlin',
    scala: 'scala',
    sbt: 'scala',
    dart: 'clike',
    proto: 'clike',
    sol: 'clike',
    sh: 'bash',
    bash: 'bash',
    zsh: 'bash',
    fish: 'bash',
    ksh: 'bash',
    bashrc: 'bash',
    zshrc: 'bash',
    profile: 'bash',
    bash_profile: 'bash',
    zprofile: 'bash',
    ps1: 'powershell',
    psm1: 'powershell',
    sql: 'sql',
    html: 'html',
    htm: 'html',
    xhtml: 'html',
    vue: 'html',
    svelte: 'html',
    astro: 'html',
    xml: 'xml',
    xsd: 'xml',
    xsl: 'xml',
    xslt: 'xml',
    plist: 'xml',
    gpx: 'xml',
    kml: 'xml',
    rss: 'xml',
    atom: 'xml',
    css: 'css',
    scss: 'scss',
    sass: 'scss',
    less: 'less',
    json: 'json',
    jsonc: 'json',
    json5: 'json',
    jsonl: 'json',
    ndjson: 'json',
    geojson: 'json',
    webmanifest: 'json',
    ipynb: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    toml: 'toml',
    ini: 'ini',
    cfg: 'ini',
    conf: 'ini',
    config: 'ini',
    properties: 'ini',
    env: 'ini',
    editorconfig: 'ini',
    gitconfig: 'ini',
    graphql: 'graphql',
    gql: 'graphql',
    diff: 'diff',
    patch: 'diff',
    md: 'markdown',
    markdown: 'markdown',
    dockerfile: 'docker',
    makefile: 'makefile',
    mk: 'makefile',
    lua: 'lua',
    pl: 'perl',
    pm: 'perl',
    r: 'r',
  })
);

/** The Prism grammar name for a file, or `text` when it has none. */
export function languageForFile(filename: string): string {
  return LANGUAGES.get(getExtension(filename)) ?? 'text';
}
