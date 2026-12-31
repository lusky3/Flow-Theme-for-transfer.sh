import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MarkdownPreview } from './MarkdownPreview';

describe('MarkdownPreview', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows loading state initially', () => {
    vi.spyOn(global, 'fetch').mockImplementation(() => new Promise(() => {}));
    render(<MarkdownPreview url="https://example.com/readme.md" filename="readme.md" />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });

  it('renders markdown content after loading', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('# Hello World'),
    } as Response);

    render(<MarkdownPreview url="https://example.com/readme.md" filename="readme.md" />);

    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument();
    });
  });

  it.each([404, 410])('says the file is gone on a %i and calls onGone', async (status) => {
    vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status } as Response);
    const onGone = vi.fn();
    render(
      <MarkdownPreview url="https://example.com/readme.md" filename="readme.md" onGone={onGone} />
    );
    expect(
      await screen.findByText('Preview not available: this file is no longer available.')
    ).toBeInTheDocument();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('says the file could not be loaded on a 500, and sends one GET', async () => {
    const spy = vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 500 } as Response);
    const onGone = vi.fn();
    render(
      <MarkdownPreview url="https://example.com/readme.md" filename="readme.md" onGone={onGone} />
    );
    expect(
      await screen.findByText('Preview not available: the file could not be loaded.')
    ).toBeInTheDocument();
    expect(onGone).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('says the file could not be loaded when there is no answer', async () => {
    vi.spyOn(global, 'fetch').mockRejectedValue(new Error('Network error'));
    render(<MarkdownPreview url="https://example.com/readme.md" filename="readme.md" />);
    expect(
      await screen.findByText('Preview not available: the file could not be loaded.')
    ).toBeInTheDocument();
  });

  it('parses bold text', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('**bold text**'),
    } as Response);

    const { container } = render(
      <MarkdownPreview url="https://example.com/readme.md" filename="readme.md" />
    );

    await waitFor(() => {
      expect(container.querySelector('strong')).toHaveTextContent('bold text');
    });
  });

  it('parses italic text', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('*italic text*'),
    } as Response);

    const { container } = render(
      <MarkdownPreview url="https://example.com/readme.md" filename="readme.md" />
    );

    await waitFor(() => {
      expect(container.querySelector('em')).toHaveTextContent('italic text');
    });
  });

  it('parses inline code', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('Use `npm install`'),
    } as Response);

    const { container } = render(
      <MarkdownPreview url="https://example.com/readme.md" filename="readme.md" />
    );

    await waitFor(() => {
      expect(container.querySelector('code')).toHaveTextContent('npm install');
    });
  });

  it('parses links', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('[GitHub](https://github.com)'),
    } as Response);

    render(<MarkdownPreview url="https://example.com/readme.md" filename="readme.md" />);

    await waitFor(() => {
      const link = screen.getByText('GitHub');
      expect(link).toHaveAttribute('href', 'https://github.com');
    });
  });

  async function renderMarkdownHtml(md: string) {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(md),
    } as Response);
    const { container } = render(
      <MarkdownPreview url="https://example.com/readme.md" filename="readme.md" />
    );
    await waitFor(() => expect(container.querySelector('article')).not.toBeNull());
    return container.querySelector('article') as HTMLElement;
  }

  it('keeps backticks and markup inside fenced code untouched', async () => {
    const article = await renderMarkdownHtml(
      '```js\nconst s = `hi ${name}`;\n# not a heading\n*not em*\n```\n\nand `inline` too'
    );
    const codeText = article.querySelector('pre code')?.textContent;
    expect(codeText).toBe('const s = `hi ${name}`;\n# not a heading\n*not em*\n');
    expect(article.querySelector('h1')).toBeNull();
    expect(article.querySelector('em')).toBeNull();
    expect(article.textContent).toContain('and inline too');
  });

  it('does not use inline code as a link or image target', async () => {
    const article = await renderMarkdownHtml(
      '[b](`x" onfocus="alert(5)`) and ![i](`y" onerror="alert(6)`)'
    );
    expect(article.querySelector('a')).toBeNull();
    expect(article.querySelector('img')).toBeNull();
    expect(article.innerHTML).not.toContain('\uE000');
    expect(article.textContent).toBe('[b](x" onfocus="alert(5)) and ![i](y" onerror="alert(6))');
    expect(article.querySelectorAll('code')).toHaveLength(2);
  });

  it('cannot add an attribute through a quote in a link or image target', async () => {
    const article = await renderMarkdownHtml(
      '[a](x"onmouseover="alert(1)) ![i](y"onerror="alert(2))'
    );
    const a = article.querySelector('a');
    expect(a?.getAttribute('href')).toBe('x"onmouseover="alert(1');
    expect(a?.hasAttribute('onmouseover')).toBe(false);
    const img = article.querySelector('img');
    expect(img?.getAttribute('src')).toBe('y"onerror="alert(2');
    expect(img?.hasAttribute('onerror')).toBe(false);
  });

  it('renders task list items as real checkboxes', async () => {
    const article = await renderMarkdownHtml('- [ ] todo\n- [x] done');
    const boxes = article.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
    expect(boxes).toHaveLength(2);
    expect(boxes[0].checked).toBe(false);
    expect(boxes[1].checked).toBe(true);
    expect(boxes[0].disabled).toBe(true);
    expect(boxes[0].className).toContain('w-4');
    expect(article.textContent).toContain('todo');
    expect(article.textContent).not.toContain('[ ]');
  });
});
