import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DecryptPanel } from './DecryptPanel';

const base = {
  url: '/id/f.txt',
  absoluteUrl: 'https://h/id/f.txt',
  filename: 'f.txt',
  size: 100,
  limited: false,
  fromHint: false,
};

function setup(over: Partial<Parameters<typeof DecryptPanel>[0]> = {}) {
  const props = {
    ...base,
    onDecrypted: vi.fn(),
    onAttempt: vi.fn(),
    onNotEncrypted: vi.fn(),
    ...over,
  };
  render(<DecryptPanel {...props} />);
  return props;
}

const submit = (pw: string) => {
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: pw } });
  fireEvent.click(screen.getByRole('button', { name: 'Decrypt and download' }));
};

describe('DecryptPanel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [404, /no longer available/],
    [410, /no longer available/],
    [503, /server answered 503/],
  ])('explains a %i answer and reports the attempt', async (status, message) => {
    vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status } as Response);
    const props = setup();
    submit('pw');
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    await waitFor(() => expect(props.onAttempt).toHaveBeenCalled());
    expect(props.onDecrypted).not.toHaveBeenCalled();
  });

  it('explains a network failure', async () => {
    vi.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    setup();
    submit('pw');
    expect(await screen.findByRole('alert')).toHaveTextContent(/request failed/);
  });

  it('falls back to a binary type when the server sends none', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      blob: () => Promise.resolve(new Blob(['x'])),
    } as Response);
    const props = setup();
    submit('pw');
    await waitFor(() => expect(props.onDecrypted).toHaveBeenCalled());
    expect((props.onDecrypted as ReturnType<typeof vi.fn>).mock.calls[0][0].contentType).toBe(
      'application/octet-stream'
    );
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('lets the visitor dismiss a hint and offers the curl command to copy', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    const props = setup({ fromHint: true });
    fireEvent.click(screen.getByRole('button', { name: /It is not/ }));
    expect(props.onNotEncrypted).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await screen.findByRole('button', { name: 'Copied!' })).toBeInTheDocument();
  });

  it('does not copy anything when the clipboard refuses', () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('no')) },
      configurable: true,
    });
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(screen.queryByRole('button', { name: 'Copied!' })).toBeNull();
  });
});
