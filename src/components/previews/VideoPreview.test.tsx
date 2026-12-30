import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { VideoPreview } from './VideoPreview';

describe('VideoPreview', () => {
  it('renders video element', () => {
    const { container } = render(
      <VideoPreview url="https://example.com/video.mp4" contentType="video/mp4" />
    );
    const video = container.querySelector('video');
    expect(video).toBeInTheDocument();
  });

  it('renders with controls', () => {
    const { container } = render(
      <VideoPreview url="https://example.com/video.mp4" contentType="video/mp4" />
    );
    const video = container.querySelector('video');
    expect(video).toHaveAttribute('controls');
  });

  it('plays the file by its url', () => {
    const { container } = render(
      <VideoPreview url="https://example.com/video.mp4" contentType="video/mp4" />
    );
    expect(container.querySelector('video')).toHaveAttribute(
      'src',
      'https://example.com/video.mp4'
    );
  });

  it('has preload metadata attribute', () => {
    const { container } = render(
      <VideoPreview url="https://example.com/video.mp4" contentType="video/mp4" />
    );
    const video = container.querySelector('video');
    expect(video).toHaveAttribute('preload', 'metadata');
  });

  it('shows the card with a reason when the browser cannot show the file', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, status: 200 } as Response);
    const { container } = render(<VideoPreview url="/a.avi" contentType="video/x-msvideo" />);
    fireEvent.error(container.querySelector('video') as Element);
    expect(
      await screen.findByText(
        /Preview not available: the browser could not load or play this video/
      )
    ).toBeInTheDocument();
    expect(container.querySelector('video')).toBeNull();
  });
});
