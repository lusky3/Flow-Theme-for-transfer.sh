import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { CodePreview } from './CodePreview';

describe('CodePreview', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows loading state initially', () => {
    vi.spyOn(global, 'fetch').mockImplementation(() => new Promise(() => {}));
    render(<CodePreview url="https://example.com/code.js" filename="code.js" />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });

  it('renders code after loading', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('const x = 1;'),
    } as Response);

    render(<CodePreview url="https://example.com/code.js" filename="code.js" />);

    await waitFor(() => {
      expect(screen.getByText(/const/)).toBeInTheDocument();
    });
  });

  it.each([404, 410])('says the file is gone on a %i and calls onGone', async (status) => {
    vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status } as Response);
    const onGone = vi.fn();
    render(<CodePreview url="https://example.com/code.js" filename="code.js" onGone={onGone} />);
    expect(
      await screen.findByText('Preview not available: this file is no longer available.')
    ).toBeInTheDocument();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('says the file could not be loaded on a 500, and sends one GET', async () => {
    const spy = vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 500 } as Response);
    const onGone = vi.fn();
    render(<CodePreview url="https://example.com/code.js" filename="code.js" onGone={onGone} />);
    expect(
      await screen.findByText('Preview not available: the file could not be loaded.')
    ).toBeInTheDocument();
    expect(onGone).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('says the file could not be loaded when there is no answer', async () => {
    vi.spyOn(global, 'fetch').mockRejectedValue(new Error('Network error'));
    render(<CodePreview url="https://example.com/code.js" filename="code.js" />);
    expect(
      await screen.findByText('Preview not available: the file could not be loaded.')
    ).toBeInTheDocument();
  });

  it('renders copy button', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('const x = 1;'),
    } as Response);

    render(<CodePreview url="https://example.com/code.js" filename="code.js" />);

    await waitFor(() => {
      expect(screen.getByTitle('Copy code')).toBeInTheDocument();
    });
  });

  it('copies code to clipboard when copy button clicked', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('const x = 1;'),
    } as Response);

    render(<CodePreview url="https://example.com/code.js" filename="code.js" />);

    await waitFor(() => {
      expect(screen.getByTitle('Copy code')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTitle('Copy code'));
    });

    expect(writeText).toHaveBeenCalledWith('const x = 1;');
  });

  it('renders line numbers', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('line1\nline2\nline3'),
    } as Response);

    render(<CodePreview url="https://example.com/code.txt" filename="code.txt" />);

    await waitFor(() => {
      expect(screen.getByText('1')).toBeInTheDocument();
      expect(screen.getByText('2')).toBeInTheDocument();
      expect(screen.getByText('3')).toBeInTheDocument();
    });
  });

  it('detects language from file extension', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('function test() {}'),
    } as Response);

    const { container } = render(
      <CodePreview url="https://example.com/code.ts" filename="code.ts" />
    );

    await waitFor(() => {
      expect(container.querySelector('pre')).toBeInTheDocument();
    });
  });

  it('falls back to text for unknown extensions', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('some content'),
    } as Response);

    const { container } = render(
      <CodePreview url="https://example.com/file.xyz" filename="file.xyz" />
    );

    await waitFor(() => {
      expect(container.querySelector('pre')).toBeInTheDocument();
    });
  });

  it('handles file without extension', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('content'),
    } as Response);

    const { container } = render(
      <CodePreview url="https://example.com/Makefile" filename="Makefile" />
    );

    await waitFor(() => {
      expect(container.querySelector('pre')).toBeInTheDocument();
    });
  });

  it('returns null when code is empty', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(''),
    } as Response);

    const { container } = render(
      <CodePreview url="https://example.com/empty.js" filename="empty.js" />
    );

    await waitFor(() => {
      // Empty string is falsy, so component returns null
      expect(container.querySelector('.relative')).not.toBeInTheDocument();
    });
  });

  it('shows plain text at once and colours it when the grammar has loaded', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('#!/bin/bash\nif [ -f x ]; then echo "hi"; fi\n'),
    } as Response);

    const { container } = render(
      <CodePreview url="https://example.com/run.sh" filename="run.sh" />
    );

    await screen.findByText(/echo/);
    // Bash is not bundled with the renderer: the coloured tokens appear once its chunk is in.
    await waitFor(() => {
      expect(container.querySelectorAll('pre span[style*="color"]').length).toBeGreaterThan(3);
    });
    expect(screen.getByText('echo').getAttribute('style')).toMatch(/color/);
  });
});
