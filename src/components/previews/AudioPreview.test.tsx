import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AudioPreview } from './AudioPreview';

describe('AudioPreview', () => {
  it('renders filename', () => {
    render(<AudioPreview url="https://example.com/song.mp3" filename="song.mp3" />);
    expect(screen.getByText('song.mp3')).toBeInTheDocument();
  });

  it('renders audio element with controls', () => {
    const { container } = render(
      <AudioPreview url="https://example.com/song.mp3" filename="song.mp3" />
    );
    const audio = container.querySelector('audio');
    expect(audio).toBeInTheDocument();
    expect(audio).toHaveAttribute('controls');
  });

  it('plays the file by its url', () => {
    const { container } = render(
      <AudioPreview url="https://example.com/song.mp3" filename="song.mp3" />
    );
    expect(container.querySelector('audio')).toHaveAttribute('src', 'https://example.com/song.mp3');
  });

  it('renders music icon', () => {
    const { container } = render(
      <AudioPreview url="https://example.com/song.mp3" filename="song.mp3" />
    );
    expect(container.querySelector('svg')).toBeInTheDocument();
  });

  it('shows the card with a reason when the browser cannot show the file', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, status: 200 } as Response);
    const { container } = render(<AudioPreview url="/a.wma" filename="a.wma" />);
    fireEvent.error(container.querySelector('audio') as Element);
    expect(
      await screen.findByText(
        /Preview not available: the browser could not load or play this audio/
      )
    ).toBeInTheDocument();
    expect(container.querySelector('audio')).toBeNull();
  });
});
