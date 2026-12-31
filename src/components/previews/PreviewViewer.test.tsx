import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('./registry', () => {
  const never = { load: () => new Promise(() => undefined), maxBytes: null, multiRequest: false };
  const VIEWERS = {
    image: { ...never, load: () => Promise.reject(new Error('chunk 404')) },
    audio: {
      ...never,
      load: () =>
        Promise.resolve({
          default: () => {
            throw new Error('viewer crashed');
          },
        }),
    },
    video: { ...never, load: () => Promise.resolve({ default: () => <p>video viewer</p> }) },
    code: never,
    markdown: never,
    table: { ...never, load: () => Promise.resolve({ default: () => <p>table viewer</p> }) },
    photo: { ...never, load: () => Promise.resolve({ default: () => <p>photo viewer</p> }) },
    notebook: { ...never, load: () => Promise.resolve({ default: () => <p>notebook viewer</p> }) },
    archive: { ...never, load: () => Promise.resolve({ default: () => <p>archive viewer</p> }) },
    pdf: { ...never, load: () => Promise.resolve({ default: () => <p>pdf viewer</p> }) },
    word: { ...never, load: () => Promise.resolve({ default: () => <p>word viewer</p> }) },
    sheet: { ...never, load: () => Promise.resolve({ default: () => <p>sheet viewer</p> }) },
    font: { ...never, load: () => Promise.resolve({ default: () => <p>font viewer</p> }) },
    model: { ...never, load: () => Promise.resolve({ default: () => <p>model viewer</p> }) },
  };
  return {
    VIEWERS,
    viewerFor: (kind: string) => (kind === 'generic' ? null : VIEWERS[kind as 'image']),
  };
});

const { PreviewViewer } = await import('./PreviewViewer');

const props = { url: '/x', filename: 'f.bin', contentType: 'application/x-test' };

describe('PreviewViewer', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the viewer once its code has loaded', async () => {
    render(<PreviewViewer kind="video" {...props} />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(await screen.findByText('video viewer')).toBeInTheDocument();
  });

  it('shows the PDF viewer for a pdf', async () => {
    render(<PreviewViewer kind="pdf" {...props} />);
    expect(await screen.findByText('pdf viewer')).toBeInTheDocument();
  });

  it('shows the font and the 3D model viewers', async () => {
    render(<PreviewViewer kind="font" {...props} />);
    expect(await screen.findByText('font viewer')).toBeInTheDocument();
    render(<PreviewViewer kind="model" {...props} />);
    expect(await screen.findByText('model viewer')).toBeInTheDocument();
  });

  it('shows the archive viewer for an archive', async () => {
    render(<PreviewViewer kind="archive" {...props} />);
    expect(await screen.findByText('archive viewer')).toBeInTheDocument();
  });

  it('shows the table and notebook viewers', async () => {
    const { unmount } = render(<PreviewViewer kind="table" {...props} />);
    expect(await screen.findByText('table viewer')).toBeInTheDocument();
    unmount();
    render(<PreviewViewer kind="notebook" {...props} />);
    expect(await screen.findByText('notebook viewer')).toBeInTheDocument();
    render(<PreviewViewer kind="photo" {...props} />);
    expect(await screen.findByText('photo viewer')).toBeInTheDocument();
  });

  it('shows the Word and Excel viewers', async () => {
    const { unmount } = render(<PreviewViewer kind="word" {...props} />);
    expect(await screen.findByText('word viewer')).toBeInTheDocument();
    unmount();
    render(<PreviewViewer kind="sheet" {...props} />);
    expect(await screen.findByText('sheet viewer')).toBeInTheDocument();
  });

  it('shows the card when the viewer chunk fails to load', async () => {
    render(<PreviewViewer kind="image" {...props} />);
    expect(await screen.findByText(/Preview not available: the viewer failed/)).toBeInTheDocument();
    expect(screen.getByText('f.bin')).toBeInTheDocument();
  });

  it('shows the card when the viewer throws', async () => {
    render(<PreviewViewer kind="audio" {...props} />);
    expect(await screen.findByText(/Preview not available: the viewer failed/)).toBeInTheDocument();
  });

  it('shows the plain card for a generic file', () => {
    render(<PreviewViewer kind="generic" {...props} />);
    expect(screen.getByText('Preview not available for this file type')).toBeInTheDocument();
  });
});
