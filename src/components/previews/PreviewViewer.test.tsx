import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('./registry', () => ({
  VIEWERS: {
    image: { load: () => Promise.reject(new Error('chunk 404')), maxBytes: null },
    audio: {
      load: () =>
        Promise.resolve({
          default: () => {
            throw new Error('viewer crashed');
          },
        }),
      maxBytes: null,
    },
    video: {
      load: () => Promise.resolve({ default: () => <p>video viewer</p> }),
      maxBytes: null,
    },
  },
}));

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
