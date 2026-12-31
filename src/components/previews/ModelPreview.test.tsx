import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dispatch } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FakeRenderer } from '../../test/fakeRenderer';
import {
  binaryStl,
  cubeGlb,
  cubeTriangles,
  cubeWith,
  glb,
  cubeBin,
  cubeJson,
} from '../../test/modelFiles';
import { ModelError } from '../../lib/model/errors';
import { parseStl } from '../../lib/model/stl';
import { parseObj } from '../../lib/model/obj';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  const { FakeRenderer: Fake } = await import('../../test/fakeRenderer');
  return { ...actual, WebGLRenderer: Fake };
});

const run = vi.hoisted(() => ({ readMeshInWorker: vi.fn() }));
vi.mock('../../lib/modelRun', () => run);

const { ModelPreview } = await import('./ModelPreview');

const props = { url: 'https://example.com/a.stl', filename: 'a.stl', contentType: 'model/stl' };

function serve(body: Uint8Array | { status: number } | 'network') {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(() => {
      if (body === 'network') return Promise.reject(new TypeError('network'));
      return Promise.resolve(
        body instanceof Uint8Array
          ? { ok: true, status: 200, arrayBuffer: () => Promise.resolve(body.buffer) }
          : { ok: false, status: body.status }
      );
    })
  );
}

const cube = () => parseStl(binaryStl(cubeTriangles()));
const viewer = () => screen.findByRole('application');
const renders = () => FakeRenderer.made[0]?.rendered.length ?? 0;

/** Waits until the picture has been still long enough for the sharp redraw after a move to be done. */
const stillPicture = async (): Promise<void> => {
  let last = -1;
  while (last !== renders()) {
    last = renders();
    await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
  }
};

/** Waits for the first picture. It may be drawn more than once, to make it sharp, so the count is not asked for. */
const firstPicture = async (): Promise<void> => {
  await waitFor(() => {
    expect(renders()).toBeGreaterThan(0);
  });
  await stillPicture();
};

beforeEach(() => {
  FakeRenderer.reset();
  run.readMeshInWorker.mockReset();
  run.readMeshInWorker.mockImplementation(() => Promise.resolve(cube()));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ModelPreview: STL and OBJ', () => {
  it('reads an STL in the worker and shows its triangles and size, after one request', async () => {
    serve(new Uint8Array([1]));
    render(<ModelPreview {...props} />);
    const view = await viewer();
    expect(await screen.findByText('12 triangles, size 2 × 2 × 2 units')).toBeInTheDocument();
    expect(run.readMeshInWorker).toHaveBeenCalledWith(
      'stl',
      expect.any(Uint8Array),
      expect.any(AbortSignal)
    );
    expect(view).toHaveAttribute(
      'aria-label',
      expect.stringContaining('3D model a.stl. 12 triangles')
    );
    expect(view).toHaveAttribute('tabindex', '0');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(FakeRenderer.made).toHaveLength(1);
  });

  it('shows nothing from a worker that answers after the viewer closed', async () => {
    let answer: Dispatch<ReturnType<typeof cube>> | undefined;
    run.readMeshInWorker.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    serve(new Uint8Array([1]));
    const view = render(<ModelPreview {...props} />);
    await waitFor(() => {
      expect(run.readMeshInWorker).toHaveBeenCalled();
    });
    view.unmount();
    await act(async () => {
      answer?.(cube());
      await Promise.resolve();
    });
    expect(FakeRenderer.made).toHaveLength(0);
  });

  it('reads an OBJ with the OBJ worker', async () => {
    run.readMeshInWorker.mockResolvedValue(
      parseObj(new TextEncoder().encode('v 0 0 0\nv 3 0 0\nv 0 5 0\nf 1 2 3\n'))
    );
    serve(new Uint8Array([1]));
    render(<ModelPreview {...props} url="https://example.com/a.obj" filename="a.obj" />);
    expect(await screen.findByText('1 triangles, size 3 × 5 × 0 units')).toBeInTheDocument();
    expect(run.readMeshInWorker.mock.calls[0][0]).toBe('obj');
  });

  it('stops the worker and frees the graphics when the viewer closes', async () => {
    serve(new Uint8Array([1]));
    const view = render(<ModelPreview {...props} />);
    await viewer();
    const signal = run.readMeshInWorker.mock.calls[0][2] as AbortSignal;
    expect(signal.aborted).toBe(false);
    view.unmount();
    expect(signal.aborted).toBe(true);
    expect(FakeRenderer.made[0].disposed).toBe(true);
    expect(FakeRenderer.made[0].contextLost).toBe(true);
  });

  it('shows the card for the reason the worker gives', async () => {
    serve(new Uint8Array([1]));
    for (const [error, words] of [
      [new ModelError('too-large'), /more than 2,000,000 triangles/],
      [new ModelError('empty'), /no triangles/],
      [Object.assign(new Error('x'), { code: 'timeout' }), /took too long/],
      [Object.assign(new Error('x'), { code: 'unavailable' }), /viewer could not be loaded/],
      [new Error('x'), /damaged or is not a 3D model/],
    ] as const) {
      run.readMeshInWorker.mockRejectedValue(error);
      const view = render(<ModelPreview {...props} />);
      expect(await screen.findByText(words)).toBeInTheDocument();
      expect(screen.queryByRole('application')).toBeNull();
      view.unmount();
    }
  });

  it('shows the card for a file whose name and first bytes say nothing', async () => {
    serve(new Uint8Array([1, 2, 3]));
    render(<ModelPreview {...props} filename="a.bin" />);
    expect(await screen.findByText(/damaged or is not a 3D model/)).toBeInTheDocument();
    expect(run.readMeshInWorker).not.toHaveBeenCalled();
  });
});

describe('ModelPreview: the view', () => {
  it('turns, zooms and resets with the keys, and draws only when asked', async () => {
    serve(new Uint8Array([1]));
    render(<ModelPreview {...props} />);
    const view = await viewer();
    await firstPicture();
    for (const key of [
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      '+',
      '-',
      '=',
      '_',
      '0',
      'Home',
    ]) {
      const before = renders();
      fireEvent.keyDown(view, { key });
      await waitFor(() => {
        expect(renders()).toBeGreaterThan(before);
      });
      await stillPicture();
    }
    const before = renders();
    const other = fireEvent.keyDown(view, { key: 'a' });
    const browserZoom = fireEvent.keyDown(view, { key: '+', ctrlKey: true });
    expect(other).toBe(true);
    expect(browserZoom).toBe(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(renders()).toBe(before);
  }, 20_000);

  it('keeps the arrow keys for the model: the page does not scroll with them', async () => {
    serve(new Uint8Array([1]));
    render(<ModelPreview {...props} />);
    const view = await viewer();
    expect(fireEvent.keyDown(view, { key: 'ArrowDown' })).toBe(false);
  });

  it('has a labelled button for every move, which draw the model again', async () => {
    serve(new Uint8Array([1]));
    render(<ModelPreview {...props} />);
    await viewer();
    await firstPicture();
    const toolbar = screen.getByRole('toolbar', { name: 'View controls' });
    const labels = [
      'Rotate left',
      'Rotate right',
      'Rotate up',
      'Rotate down',
      'Zoom in',
      'Zoom out',
      'Reset view',
    ];
    for (const label of labels) {
      const before = renders();
      fireEvent.click(screen.getByRole('button', { name: label }));
      await waitFor(() => {
        // the picture may already have been drawn again to make it sharp
        expect(renders()).toBeGreaterThan(before);
      });
      await stillPicture();
    }
    expect(toolbar.querySelectorAll('button')).toHaveLength(labels.length);
  }, 20_000);

  it('turns with a drag and zooms with the wheel, and tells a phone how to scroll past it', async () => {
    serve(new Uint8Array([1]));
    render(<ModelPreview {...props} />);
    const view = await viewer();
    await firstPicture();
    const down = new MouseEvent('pointerdown', { clientX: 10, clientY: 10, bubbles: true });
    Object.assign(down, { pointerId: 1, pointerType: 'touch' });
    const move = new MouseEvent('pointermove', { clientX: 60, clientY: 10, bubbles: true });
    Object.assign(move, { pointerId: 1, pointerType: 'touch' });
    const still = renders();
    view.dispatchEvent(down);
    view.dispatchEvent(move);
    await waitFor(() => {
      expect(renders()).toBeGreaterThan(still);
    });
    await stillPicture();
    const dragged = renders();
    fireEvent.wheel(view, { deltaY: 100 });
    await waitFor(() => {
      expect(renders()).toBeGreaterThan(dragged);
    });
    expect(screen.getByText(/On a phone, drag sideways to rotate/)).toBeInTheDocument();
    expect(view).toHaveClass('touch-pan-y');
  });
});

describe('ModelPreview: GLB', () => {
  it('checks the file, loads it and shows what the file draws', async () => {
    serve(cubeGlb());
    render(<ModelPreview {...props} url="https://example.com/a.glb" filename="a.glb" />);
    expect(await screen.findByText('12 triangles, size 2 × 2 × 2 units')).toBeInTheDocument();
    expect(run.readMeshInWorker).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'one that asks for billions of elements',
      cubeWith((j) => ((j.accessors as { count: number }[])[0].count = 4e9)),
      /more memory or more parts/,
    ],
    [
      'one that needs Draco',
      cubeWith((j) => (j.extensionsRequired = ['KHR_draco_mesh_compression'])),
      /KHR_draco_mesh_compression/,
    ],
    [
      'one with a file next to it',
      cubeWith((j) => (j.buffers = [{ byteLength: 432, uri: 'a.bin' }])),
      /outside it/,
    ],
    ['one that is not a GLB', new Uint8Array(40), /damaged or is not a 3D model/],
  ])('shows the card for %s, and never starts the loader', async (_name, file, words) => {
    serve(file);
    render(<ModelPreview {...props} url="https://example.com/a.glb" filename="a.glb" />);
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(FakeRenderer.made).toHaveLength(0);
  });

  it('shows the card when the loader cannot read what the check let through', async () => {
    const file = glb(
      (() => {
        const json = cubeJson();
        (json.accessors as { count: number }[])[0].count = 3000;
        return json;
      })(),
      cubeBin()
    );
    serve(file);
    render(<ModelPreview {...props} url="https://example.com/a.glb" filename="a.glb" />);
    expect(await screen.findByText(/damaged or is not a 3D model/)).toBeInTheDocument();
    expect(FakeRenderer.made[0].disposed).toBe(true);
  });

  it('shows nothing, and frees the model, when it closes while the loader works', async () => {
    serve(cubeGlb());
    const view = render(
      <ModelPreview {...props} url="https://example.com/a.glb" filename="a.glb" />
    );
    await viewer();
    view.unmount();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(FakeRenderer.made[0].disposed).toBe(true);
  });

  it('shows nothing when it closes while the loader fails', async () => {
    const json = cubeJson();
    (json.accessors as { count: number }[])[0].count = 3000;
    serve(glb(json, cubeBin()));
    const view = render(
      <ModelPreview {...props} url="https://example.com/a.glb" filename="a.glb" />
    );
    await viewer();
    view.unmount();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(FakeRenderer.made[0].disposed).toBe(true);
  });
});

describe('ModelPreview: what goes wrong', () => {
  it('shows the card where there is no WebGL', async () => {
    FakeRenderer.failing = true;
    serve(new Uint8Array([1]));
    render(<ModelPreview {...props} />);
    expect(await screen.findByText(/WebGL is not available/)).toBeInTheDocument();
    expect(screen.queryByRole('application')).toBeNull();
  });

  it('shows the card, and frees everything, when the browser takes the graphics away', async () => {
    serve(new Uint8Array([1]));
    render(<ModelPreview {...props} />);
    await viewer();
    const canvas = FakeRenderer.made[0].domElement;
    act(() => {
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    });
    expect(await screen.findByText(/stopped the 3D graphics/)).toBeInTheDocument();
    expect(FakeRenderer.made[0].disposed).toBe(true);
  });

  it('shows the card for a model over 25 MB, and does not read it', async () => {
    serve(new Uint8Array(25 * 1024 * 1024 + 1));
    render(<ModelPreview {...props} />);
    expect(await screen.findByText(/larger than 25 MB/)).toBeInTheDocument();
    expect(run.readMeshInWorker).not.toHaveBeenCalled();
    expect(FakeRenderer.made).toHaveLength(0);
  });

  it('does not blame the file for a request that failed, and says when it is gone', async () => {
    serve('network');
    const first = render(<ModelPreview {...props} />);
    expect(await screen.findByText(/the file could not be loaded/)).toBeInTheDocument();
    first.unmount();
    serve({ status: 404 });
    const onGone = vi.fn();
    render(<ModelPreview {...props} onGone={onGone} />);
    expect(await screen.findByText(/no longer available/)).toBeInTheDocument();
    expect(onGone).toHaveBeenCalled();
  });
});
