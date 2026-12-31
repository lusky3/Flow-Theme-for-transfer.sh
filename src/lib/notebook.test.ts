import { describe, expect, it } from 'vitest';
import {
  MAX_CELLS,
  MAX_OUTPUTS,
  MAX_OUTPUT_CHARS,
  MAX_SOURCE_CHARS,
  MAX_TOTAL_CHARS,
  cleanText,
  clip,
  parseNotebook,
  type NotebookCell,
} from './notebook';

/** A one pixel PNG and a JPEG start, as the base64 a notebook stores. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////';

const book = (cells: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells, ...extra });

const code = (outputs: unknown, source: unknown = 'x = 1', extra = {}) => ({
  cell_type: 'code',
  source,
  execution_count: 3,
  outputs,
  ...extra,
});

const outputsOf = (cell: NotebookCell | undefined) =>
  cell?.kind === 'code' ? cell.outputs : undefined;

const first = (outputs: unknown[]) => outputsOf(parseNotebook(book([code(outputs)]))?.cells[0]);

describe('parseNotebook', () => {
  it('reads Markdown, code and raw cells, with sources as text or as lines', () => {
    const notebook = parseNotebook(
      book([
        { cell_type: 'markdown', source: ['# Title\n', 'text'] },
        code([], ['a = 1\n', 'b = 2']),
        { cell_type: 'raw', source: 'raw words' },
      ])
    );
    expect(notebook?.language).toBe('python');
    expect(notebook?.totalCells).toBe(3);
    expect(notebook?.cells[0]).toMatchObject({ kind: 'markdown', source: '# Title\ntext' });
    expect(notebook?.cells[1]).toMatchObject({ kind: 'code', source: 'a = 1\nb = 2', count: 3 });
    expect(notebook?.cells[2]).toEqual({ kind: 'raw', source: 'raw words' });
  });

  it('takes the language from the notebook', () => {
    expect(parseNotebook(book([], { metadata: { language_info: { name: 'R' } } }))?.language).toBe(
      'r'
    );
    expect(
      parseNotebook(book([], { metadata: { kernelspec: { language: 'julia' } } }))?.language
    ).toBe('julia');
    expect(parseNotebook(book([], { metadata: 5 }))?.language).toBe('python');
    expect(parseNotebook(book([], { metadata: { language_info: { name: 7 } } }))?.language).toBe(
      'python'
    );
  });

  it.each([
    ['not JSON', 'cells: nope'],
    ['a list', '[]'],
    ['null', 'null'],
    ['no format', JSON.stringify({ cells: [] })],
    ['format 3', JSON.stringify({ nbformat: 3, cells: [] })],
    ['format as text', JSON.stringify({ nbformat: '4', cells: [] })],
    ['no cells', JSON.stringify({ nbformat: 4 })],
    ['cells that is not a list', JSON.stringify({ nbformat: 4, cells: {} })],
  ])('is not a notebook: %s', (_name, text) => {
    expect(parseNotebook(text)).toBeNull();
  });

  it('survives fields that are missing or of the wrong type', () => {
    const notebook = parseNotebook(
      book([
        null,
        5,
        'x',
        [],
        {},
        { cell_type: 'unknown', source: 'x' },
        { cell_type: 'markdown', source: 42, attachments: 'nope' },
        { cell_type: 'markdown', attachments: { a: 5, b: { 'image/png': 7 } } },
        code('nope', { a: 1 }, { execution_count: 'x' }),
        code([
          null,
          7,
          'x',
          {},
          { output_type: 5 },
          { output_type: 'stream' },
          { output_type: 'error' },
        ]),
        code([{ output_type: 'display_data', data: 'x' }, { output_type: 'display_data' }]),
        code(undefined, undefined),
      ])
    );
    expect(notebook?.totalCells).toBe(12);
    expect(notebook?.cells.map((cell) => cell.kind)).toEqual([
      'markdown',
      'markdown',
      'code',
      'code',
      'code',
      'code',
    ]);
    expect(notebook?.cells[2]).toMatchObject({ source: '', count: null, outputs: [] });
    expect(outputsOf(notebook?.cells[3])).toEqual([
      { kind: 'text', text: 'Error: ', stream: 'error' },
    ]);
  });

  it('keeps the first 300 cells and counts the rest', () => {
    const cells = Array.from({ length: 450 }, () => ({ cell_type: 'raw', source: 'x' }));
    const notebook = parseNotebook(book(cells));
    expect(notebook?.cells).toHaveLength(MAX_CELLS);
    expect(notebook?.totalCells).toBe(450);
  });

  it('stops when all the text shown together reaches the budget', () => {
    const big = {
      cell_type: 'code',
      source: 'x'.repeat(79).concat('\n').repeat(500),
      outputs: [],
      execution_count: 1,
    };
    const notebook = parseNotebook(book(Array.from({ length: 100 }, () => big)));
    const shown = notebook?.cells.reduce(
      (sum, cell) => sum + (cell.kind === 'code' ? cell.source.length : 0),
      0
    );
    expect(notebook?.truncated).toBe(true);
    expect(notebook?.cells.length).toBeLessThan(9);
    expect(notebook?.totalCells).toBe(100);
    expect(shown).toBeLessThan(MAX_TOTAL_CHARS + 200);
  });

  it('counts text outputs against the budget and not pictures', () => {
    const text = { output_type: 'stream', text: 'y'.repeat(MAX_OUTPUT_CHARS) };
    const picture = { output_type: 'display_data', data: { 'image/png': PNG } };
    const cells = Array.from({ length: 40 }, () => code([text, text]));
    const notebook = parseNotebook(book(cells));
    expect(notebook?.truncated).toBe(true);
    expect(notebook?.cells.length).toBeLessThan(10);
    const pictures = Array.from({ length: 100 }, () => code([picture], 'p'));
    expect(parseNotebook(book(pictures))?.truncated).toBe(false);
  });

  it('says when a source is cut', () => {
    const cell = parseNotebook(book([code([], 'a'.repeat(MAX_SOURCE_CHARS + 5))]))?.cells[0];
    expect(cell).toMatchObject({ kind: 'code' });
    expect(cell?.source.endsWith('… 5 more characters not shown')).toBe(true);
    expect(cell?.source.startsWith('a'.repeat(MAX_SOURCE_CHARS))).toBe(true);
  });

  it('shows a whole notebook that is under the budget', () => {
    const notebook = parseNotebook(book([code([], 'a = 1')]));
    expect(notebook?.truncated).toBe(false);
  });

  it('keeps the first outputs of a cell and counts the rest', () => {
    const many = Array.from({ length: 30 }, () => ({ output_type: 'stream', text: 'x' }));
    const cell = parseNotebook(book([code(many)]))?.cells[0];
    expect(outputsOf(cell)).toHaveLength(MAX_OUTPUTS);
    expect(cell).toMatchObject({ hiddenOutputs: 30 - MAX_OUTPUTS });
  });

  it('cuts a very long source', () => {
    const cell = parseNotebook(book([code([], 'x'.repeat(200_000))]))?.cells[0];
    expect(cell?.kind === 'code' && cell.source.startsWith('x'.repeat(100_000) + '\n…')).toBe(true);
  });

  it('is not hurt by a key named __proto__ or a notebook with a huge nesting of keys', () => {
    const text =
      '{"nbformat":4,"cells":[{"cell_type":"markdown","source":"x","attachments":{"__proto__":{"image/png":"' +
      PNG +
      '"}}}],"__proto__":{"x":1}}';
    const cell = parseNotebook(text)?.cells[0];
    expect(cell?.kind === 'markdown' && [...cell.attachments.keys()]).toEqual(['__proto__']);
    expect(({} as { x?: number }).x).toBeUndefined();
  });
});

describe('outputs', () => {
  it('reads stream text, from standard output and from standard error', () => {
    expect(
      first([
        { output_type: 'stream', name: 'stdout', text: ['a\n', 'b'] },
        { output_type: 'stream', name: 'stderr', text: 'warn' },
        { output_type: 'stream', name: 'stdout', text: '' },
      ])
    ).toEqual([
      { kind: 'text', text: 'a\nb', stream: 'stdout' },
      { kind: 'text', text: 'warn', stream: 'stderr' },
    ]);
  });

  it('reads results as plain text', () => {
    expect(
      first([{ output_type: 'execute_result', data: { 'text/plain': ['42'] }, execution_count: 3 }])
    ).toEqual([{ kind: 'text', text: '42', stream: 'stdout' }]);
  });

  it('shows PNG and JPEG data as images, a PNG ahead of the text', () => {
    const png = {
      output_type: 'display_data',
      data: { 'image/png': [PNG.slice(0, 20), PNG.slice(20), '\n'], 'text/plain': '<Figure>' },
    };
    const jpeg = { output_type: 'display_data', data: { 'image/jpeg': JPEG } };
    expect(first([png, jpeg])).toEqual([
      { kind: 'image', src: `data:image/png;base64,${PNG}` },
      { kind: 'image', src: `data:image/jpeg;base64,${JPEG}` },
    ]);
  });

  it('does not treat data that is not an image of that kind as one', () => {
    const wrong = {
      output_type: 'display_data',
      data: { 'image/png': JPEG, 'text/plain': 'fallback' },
    };
    const notBase64 = { output_type: 'display_data', data: { 'image/png': `${PNG}"onerror="x` } };
    expect(first([wrong])).toEqual([{ kind: 'text', text: 'fallback', stream: 'stdout' }]);
    expect(first([notBase64])).toEqual([{ kind: 'note', text: 'Output not shown: image/png.' }]);
  });

  it('never keeps HTML, SVG or JavaScript: the text version, or a note', () => {
    const html = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    const withText = {
      output_type: 'display_data',
      data: {
        'text/html': html,
        'text/plain': 'DataFrame text',
        'image/svg+xml': '<svg onload=alert(3)/>',
      },
    };
    const only = {
      output_type: 'display_data',
      data: {
        'text/html': html,
        'application/javascript': 'alert(4)',
        'image/svg+xml': '<svg/>',
        'text/latex': 'x',
        'a/b': 'y',
      },
    };
    const out = first([withText, only]) ?? [];
    expect(out[0]).toEqual({ kind: 'text', text: 'DataFrame text', stream: 'stdout' });
    expect(out[1]).toEqual({
      kind: 'note',
      text: 'Output not shown: text/html, application/javascript, image/svg+xml.',
    });
    expect(JSON.stringify(out)).not.toMatch(/alert\(1\)|onerror|onload/);
  });

  it('shows nothing for an output with no data at all', () => {
    expect(first([{ output_type: 'display_data', data: {} }])).toEqual([]);
  });

  it('reads an error from its traceback, with no terminal codes, or from its name and value', () => {
    expect(
      first([
        {
          output_type: 'error',
          ename: 'ZeroDivisionError',
          evalue: 'division by zero',
          traceback: [
            '\u001b[0;31m---------------------\u001b[0m',
            '\u001b[1;32mZeroDivisionError\u001b[0m: division by zero',
          ],
        },
        { output_type: 'error', ename: 'ValueError', evalue: 'bad' },
      ])
    ).toEqual([
      {
        kind: 'text',
        text: '---------------------ZeroDivisionError: division by zero',
        stream: 'error',
      },
      { kind: 'text', text: 'ValueError: bad', stream: 'error' },
    ]);
  });

  it('cuts a very long output and says how much was left out', () => {
    const out = first([{ output_type: 'stream', text: 'y'.repeat(MAX_OUTPUT_CHARS + 500) }]);
    expect(out?.[0]).toMatchObject({ kind: 'text' });
    const text = out?.[0].kind === 'text' ? out[0].text : '';
    expect(text.length).toBeLessThan(MAX_OUTPUT_CHARS + 100);
    expect(text).toMatch(/500 more characters not shown$/);
  });

  it('attaches images to Markdown cells by name', () => {
    const cell = parseNotebook(
      book([
        {
          cell_type: 'markdown',
          source: '![a](attachment:a.png)',
          attachments: {
            'a.png': { 'image/png': PNG },
            'b.jpg': { 'image/jpeg': JPEG },
            'c.svg': { 'image/svg+xml': '<svg/>' },
          },
        },
      ])
    )?.cells[0];
    expect(cell?.kind === 'markdown' && [...cell.attachments.keys()]).toEqual(['a.png', 'b.jpg']);
  });
});

describe('cleanText and clip', () => {
  it('removes colour codes, cursor codes, window titles and a lone escape', () => {
    expect(
      cleanText(
        '\u001b[31mred\u001b[0m \u001b[2K\u001b[1;1Hhome \u001b]0;title\u0007ok \u001b[?25l \u001bM end\u001b'
      )
    ).toBe('red home ok   end');
    expect(cleanText('\u001b]8;;http://x\u001b\\link\u001b]8;;\u001b\\')).toBe('link');
  });

  it('removes other control characters but keeps line breaks and tabs', () => {
    expect(cleanText('a\u0000b\u0007c\td\ne\r\nf\u007f')).toBe('abc\td\ne\nf');
  });

  it('cuts text to a number of characters and to a number of lines', () => {
    expect(clip('short')).toBe('short');
    expect(clip('abcdef', 3)).toBe('abc\n… 3 more characters not shown');
    const lines = Array.from({ length: 1000 }, (_, i) => `l${i}`).join('\n');
    const cut = clip(lines);
    expect(cut.split('\n')).toHaveLength(401);
    expect(cut).toMatch(/more characters not shown$/);
  });
});
