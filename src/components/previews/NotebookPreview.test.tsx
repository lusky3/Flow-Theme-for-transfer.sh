import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { NotebookPreview, notebookMarkdown } from './NotebookPreview';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

const book = (cells: unknown[]) =>
  JSON.stringify({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: { language_info: { name: 'python' } },
    cells,
  });

const md = (source: string, attachments?: unknown) => ({
  cell_type: 'markdown',
  source,
  ...(attachments ? { attachments } : {}),
});
const code = (outputs: unknown[], source = 'print(1)') => ({
  cell_type: 'code',
  source,
  execution_count: 2,
  outputs,
});

function serve(text: string) {
  return vi.spyOn(global, 'fetch').mockResolvedValue({
    ok: true,
    status: 200,
    text: () => Promise.resolve(text),
  } as Response);
}

const props = { url: '/token/book.ipynb', filename: 'book.ipynb', contentType: '' };

async function show(text: string) {
  const spy = serve(text);
  const view = render(<NotebookPreview {...props} />);
  await waitFor(() => {
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
  });
  return { ...view, spy };
}

describe('NotebookPreview', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows Markdown, code and the outputs, with one GET', async () => {
    const { container, spy } = await show(
      book([
        md('# Heading\n\nSome **bold** text'),
        code([
          { output_type: 'stream', name: 'stdout', text: 'hello out\n' },
          { output_type: 'stream', name: 'stderr', text: 'careful\n' },
          { output_type: 'execute_result', data: { 'text/plain': '42' } },
          { output_type: 'display_data', data: { 'image/png': PNG } },
          { output_type: 'error', ename: 'E', evalue: 'v', traceback: ['\u001b[31mboom\u001b[0m'] },
        ]),
        { cell_type: 'raw', source: 'raw cell words' },
      ])
    );
    expect(screen.getByRole('heading', { name: 'Heading' })).toBeInTheDocument();
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(container.textContent).toContain('print');
    expect(screen.getByText('In [2]:')).toBeInTheDocument();
    expect(screen.getAllByText(/In \[/)).toHaveLength(1);
    expect(screen.getByText(/hello out/)).toBeInTheDocument();
    expect(screen.getByText(/careful/)).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument();
    expect(screen.getByText('raw cell words')).toBeInTheDocument();
    expect(container.querySelector('img')?.getAttribute('src')).toBe(
      `data:image/png;base64,${PNG}`
    );
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('never renders HTML output: a script, an image with onerror, an SVG', async () => {
    const html = '<script>window.hacked=1</script><img src=x onerror="window.hacked=2"><b>bold</b>';
    const { container } = await show(
      book([
        code([
          {
            output_type: 'display_data',
            data: { 'text/html': html, 'text/plain': 'plain version' },
          },
          {
            output_type: 'display_data',
            data: { 'text/html': html, 'image/svg+xml': '<svg onload="window.hacked=3"></svg>' },
          },
          {
            output_type: 'display_data',
            data: { 'application/javascript': 'window.hacked=4' },
          },
        ]),
      ])
    );
    expect(screen.getByText('plain version')).toBeInTheDocument();
    expect(screen.getByText('Output not shown: text/html, image/svg+xml.')).toBeInTheDocument();
    expect(screen.getByText('Output not shown: application/javascript.')).toBeInTheDocument();
    expect(container.querySelector('script, svg, b, img')).toBeNull();
    expect((window as { hacked?: number }).hacked).toBeUndefined();
  });

  it('shows raw HTML written in a Markdown cell as text', async () => {
    const { container } = await show(
      book([md('<script>window.hacked=5</script> and <img src=x onerror="window.hacked=6">')])
    );
    expect(container.querySelector('script, img')).toBeNull();
    expect(container.textContent).toContain('<script>');
    expect((window as { hacked?: number }).hacked).toBeUndefined();
  });

  it('has no javascript: link, in any spelling, and keeps web links', async () => {
    const { container } = await show(
      book([
        md(
          '[a](javascript:alert(1)) [b](JaVaScRiPt:alert(2)) [c](vbscript:x) [d](data:text/html,x) [e](https://example.com/page) [f](mailto:me@example.com) [g](relative/path.html)'
        ),
      ])
    );
    const hrefs = [...container.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['https://example.com/page', 'mailto:me@example.com']);
    expect(container.innerHTML).not.toMatch(/javascript:/i);
    const link = container.querySelector('a[href]');
    expect(link?.getAttribute('rel')).toContain('noopener');
  });

  it('shows an image on another site as a link, and never as an image', async () => {
    const { container } = await show(
      book([
        md(
          '![chart](https://tracker.example/pixel.png) ![proto](//cdn.example/x.png) ![plain](http://insecure.example/x.png) ![local](pictures/x.png)'
        ),
      ])
    );
    expect(container.querySelector('img')).toBeNull();
    const links = [...container.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([
      'https://tracker.example/pixel.png',
      'https://cdn.example/x.png',
      'http://insecure.example/x.png',
    ]);
    expect(screen.getByText('Image: chart')).toBeInTheDocument();
    expect(screen.getByText('local')).toBeInTheDocument();
  });

  it('names a link or a missing image by its address when the image has no description', () => {
    const html = notebookMarkdown('![](https://img.example/a.png) ![](local.png)', new Map());
    const host = new DOMParser().parseFromString(html, 'text/html').body;
    expect(host.textContent).toContain('Image: https://img.example/a.png');
    expect(host.textContent).toContain('image');
    expect(host.querySelector('img')).toBeNull();
  });

  it('shows an image attached to the cell, and one stored as PNG or JPEG data', () => {
    const attachments = new Map([['pic.png', `data:image/png;base64,${PNG}`]]);
    const html = notebookMarkdown(
      `![a](attachment:pic.png) ![b](attachment:other.png) ![c](data:image/png;base64,${PNG}) ![d](data:image/svg+xml;base64,PHN2Zz4=) ![e](data:image/png;base64,$$$)`,
      attachments
    );
    const host = new DOMParser().parseFromString(html, 'text/html').body;
    expect([...host.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual([
      `data:image/png;base64,${PNG}`,
      `data:image/png;base64,${PNG}`,
    ]);
    expect(host.querySelector('a[href]')).toBeNull();
  });

  it('does not put an attached image that is named like a remote one on the page', () => {
    const html = notebookMarkdown('![x](attachment:https://evil.test/a.png)', new Map());
    expect(html).not.toMatch(/<img/);
  });

  it('keeps an attachment with an address that has an ampersand', () => {
    const attachments = new Map([['a&b.png', `data:image/png;base64,${PNG}`]]);
    expect(notebookMarkdown('![x](attachment:a&b.png)', attachments)).toMatch(/<img/);
  });

  it('says how many cells are shown when the text budget runs out', async () => {
    const cell = {
      cell_type: 'code',
      source: 'x'.repeat(79).concat('\n').repeat(500),
      outputs: [],
    };
    await show(book(Array.from({ length: 30 }, () => cell)));
    expect(screen.getByRole('status')).toHaveTextContent(/first \d of 30 cells/);
  });

  it('says when cells and outputs are left out', async () => {
    const cells = Array.from({ length: 320 }, () => ({ cell_type: 'raw', source: 'row' }));
    await show(book(cells));
    expect(screen.getByRole('status')).toHaveTextContent('first 300 of 320 cells');
    expect(screen.getAllByText('row')).toHaveLength(300);
  });

  it('shows an empty marker for a cell that was never run', async () => {
    await show(book([{ cell_type: 'code', source: 'x', outputs: [] }]));
    expect(screen.getByText(/In \[\s*\]:/)).toBeInTheDocument();
  });

  it('says when a cell has more outputs than are shown', async () => {
    const outputs = Array.from({ length: 25 }, () => ({ output_type: 'stream', text: 'o' }));
    await show(book([code(outputs)]));
    expect(screen.getByText('5 more outputs not shown.')).toBeInTheDocument();
  });

  it('shows a file that is not a notebook as JSON source', async () => {
    await show('{"nbformat": 3, "cells": [], "note": "old format"}');
    expect(screen.getByText(/old format/)).toBeInTheDocument();
    expect(screen.queryByText(/In \[/)).not.toBeInTheDocument();
  });

  it('shows the card for a file that is not a notebook and too large for the source', async () => {
    await show(`{"x": "${'a'.repeat(1024 * 1024 + 10)}"}`);
    expect(screen.getByText(/not a notebook, and it is too large/)).toBeInTheDocument();
  });

  it('shows the card when the file is empty or cannot be loaded', async () => {
    const { unmount } = await show('');
    expect(screen.getByText(/the file is empty/)).toBeInTheDocument();
    unmount();
    vi.restoreAllMocks();
    const onGone = vi.fn();
    vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 410 } as Response);
    render(<NotebookPreview {...props} onGone={onGone} />);
    expect(await screen.findByText(/no longer available/)).toBeInTheDocument();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('tells the page about PGP armour', async () => {
    const onPgp = vi.fn();
    serve('-----BEGIN PGP MESSAGE-----\n\nabc\n-----END PGP MESSAGE-----\n');
    render(<NotebookPreview {...props} onPgp={onPgp} />);
    await waitFor(() => {
      expect(onPgp).toHaveBeenCalled();
    });
  });

  it('sends no request but the one for the file', async () => {
    const { spy } = await show(
      book([
        md('![x](https://tracker.example/p.png) [l](https://example.com)'),
        code([
          {
            output_type: 'display_data',
            data: { 'text/html': '<img src="https://t.example/x.gif">' },
          },
        ]),
      ])
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('img')).toBeNull();
  });
});
