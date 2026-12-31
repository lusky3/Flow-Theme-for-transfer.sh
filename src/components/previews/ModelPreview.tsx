import { useCallback, useEffect, useRef, useState, type Dispatch, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useLoadBody } from '../../hooks/useLoadBody';
import { ModelError, failureOf, modelReason, type ModelFailure } from '../../lib/model/errors';
import { modelFormat } from '../../lib/model/format';
import { loadGlb } from '../../lib/model/gltf';
import { inspectGlb } from '../../lib/model/glb';
import { attachGestures } from '../../lib/model/gestures';
import type { MeshData } from '../../lib/model/mesh';
import { keyAction, type KeyAction } from '../../lib/model/orbit';
import { ModelScene, disposeObject, meshObject, type ModelInfo } from '../../lib/model/scene';
import { readMeshInWorker } from '../../lib/modelRun';
import { MAX_MODEL_BYTES } from '../../lib/preview';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';
import type { ViewerProps } from './registry';

const TOO_BIG = `this model is larger than ${MAX_MODEL_BYTES / (1024 * 1024)} MB.`;

const count = (n: number) => n.toLocaleString('en-US');
/** A length with three significant digits. */
const length = (n: number) => count(Number(n.toPrecision(3)));

/** What is drawn: the triangles an STL or OBJ was read into, or the bytes of a GLB that passed its checks. */
type Payload =
  | { readonly kind: 'mesh'; readonly mesh: MeshData; readonly triangles: number }
  | { readonly kind: 'glb'; readonly bytes: Uint8Array; readonly triangles: number };

type Loaded =
  | { readonly status: 'working' }
  | { readonly status: 'ready'; readonly payload: Payload }
  | { readonly status: 'failed'; readonly reason: string };

const failed = (error: unknown): Loaded => {
  const { code, detail } = failureOf(error);
  return { status: 'failed', reason: modelReason(code, detail) };
};

/**
 * Reads the model: an STL or OBJ in a worker that is stopped when it answers and when the viewer
 * closes, a GLB by checking its JSON first. Nothing is shown for a run that was stopped.
 */
function useModelData(bytes: Uint8Array, filename: string): Loaded {
  const [done, setDone] = useState<{ bytes: Uint8Array; state: Loaded } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const settle = (state: Loaded) => {
      if (!controller.signal.aborted) setDone({ bytes, state });
    };
    const format = modelFormat(filename, bytes);
    if (format === 'glb') {
      try {
        const { triangles } = inspectGlb(bytes);
        settle({ status: 'ready', payload: { kind: 'glb', bytes, triangles } });
      } catch (error) {
        settle(failed(error));
      }
    } else if (format) {
      readMeshInWorker(format, bytes, controller.signal).then(
        (mesh) => {
          settle({ status: 'ready', payload: { kind: 'mesh', mesh, triangles: mesh.triangles } });
        },
        (error: unknown) => {
          settle(failed(error));
        }
      );
    } else {
      settle(failed(new ModelError('damaged')));
    }
    return () => {
      controller.abort();
    };
  }, [bytes, filename]);
  return done?.bytes === bytes ? done.state : { status: 'working' };
}

const BUTTON =
  'inline-flex h-10 w-10 items-center justify-center rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800';

interface ControlProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}

function Control({ label, onPress, children }: ControlProps) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onPress} className={BUTTON}>
      {children}
    </button>
  );
}

const ICON = 'h-5 w-5';

/** Builds what is drawn: the grey mesh for STL and OBJ, the scene of the file for a GLB. */
function build(payload: Payload) {
  return payload.kind === 'mesh'
    ? Promise.resolve(meshObject(payload.mesh))
    : loadGlb(payload.bytes);
}

interface CanvasProps {
  readonly payload: Payload;
  readonly filename: string;
  readonly onFailure: Dispatch<ModelFailure>;
}

/** The picture, its controls and the words for a screen reader. */
function ModelCanvas({ payload, filename, onFailure }: CanvasProps) {
  // the element is state, so the effects run once it exists
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const scene = useRef<ModelScene | null>(null);
  const [info, setInfo] = useState<ModelInfo | null>(null);

  useEffect(() => {
    if (!element) return undefined;
    let made: ModelScene;
    try {
      made = new ModelScene(element, {
        onLost: () => {
          onFailure('context-lost');
        },
      });
    } catch (error) {
      onFailure(failureOf(error).code);
      return undefined;
    }
    scene.current = made;
    let stopped = false;
    const stopGestures = attachGestures(element, {
      rotate: (dx, dy) => {
        made.rotatePixels(dx, dy);
      },
      zoom: (factor) => {
        made.zoomBy(factor);
      },
    });
    build(payload).then(
      (object) => {
        if (stopped) disposeObject(object);
        else setInfo(made.show(object));
      },
      (error: unknown) => {
        if (!stopped) onFailure(failureOf(error).code);
      }
    );
    return () => {
      stopped = true;
      stopGestures();
      made.dispose();
      scene.current = null;
    };
  }, [element, payload, onFailure]);

  const act = useCallback((action: KeyAction) => {
    if (action.kind === 'rotate') scene.current?.rotateBy(action.dTheta, action.dPhi);
    else if (action.kind === 'zoom') scene.current?.zoomBy(action.factor);
    else scene.current?.reset();
  }, []);
  // the keys are heard by the element itself, so that a keyboard user can turn the model
  useEffect(() => {
    if (!element) return undefined;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const action = event.ctrlKey || event.metaKey || event.altKey ? null : keyAction(event.key);
      if (!action) return;
      event.preventDefault();
      act(action);
    };
    element.addEventListener('keydown', onKeyDown);
    return () => {
      element.removeEventListener('keydown', onKeyDown);
    };
  }, [element, act]);
  const turn = (dTheta: number, dPhi: number) => () => {
    act({ kind: 'rotate', dTheta, dPhi });
  };
  const zoom = (factor: number) => () => {
    act({ kind: 'zoom', factor });
  };
  const summary = `${count(payload.triangles)} triangles${
    info ? `, size ${info.size.map(length).join(' × ')} units` : ''
  }`;
  return (
    <div className="min-w-0 max-w-full space-y-2">
      <div
        ref={setElement}
        // a keyboard user turns the model with the arrow keys once the picture has focus
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        role="application"
        aria-roledescription="3D model viewer"
        aria-label={`3D model ${filename}. ${summary}. Arrow keys turn it, plus and minus zoom, zero resets.`}
        className="h-[min(70vh,32rem)] min-h-64 w-full touch-pan-y overflow-hidden rounded-lg border border-gray-200 bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:border-gray-800 dark:bg-gray-900"
      />
      <div role="toolbar" aria-label="View controls" className="flex flex-wrap items-center gap-2">
        <Control label="Rotate left" onPress={turn(-Math.PI / 12, 0)}>
          <ChevronLeft className={ICON} />
        </Control>
        <Control label="Rotate right" onPress={turn(Math.PI / 12, 0)}>
          <ChevronRight className={ICON} />
        </Control>
        <Control label="Rotate up" onPress={turn(0, -Math.PI / 12)}>
          <ChevronUp className={ICON} />
        </Control>
        <Control label="Rotate down" onPress={turn(0, Math.PI / 12)}>
          <ChevronDown className={ICON} />
        </Control>
        <Control label="Zoom in" onPress={zoom(0.8)}>
          <ZoomIn className={ICON} />
        </Control>
        <Control label="Zoom out" onPress={zoom(1.25)}>
          <ZoomOut className={ICON} />
        </Control>
        <Control
          label="Reset view"
          onPress={() => {
            act({ kind: 'reset' });
          }}
        >
          <RotateCcw className={ICON} />
        </Control>
      </div>
      <output className="block text-sm text-gray-600 dark:text-gray-400">{summary}</output>
      <p className="text-sm text-gray-600 dark:text-gray-400">
        Drag to rotate, scroll or pinch to zoom. On a phone, drag sideways to rotate; dragging up or
        down scrolls the page.
      </p>
    </div>
  );
}

interface RunProps extends Pick<ViewerProps, 'filename' | 'contentType'> {
  readonly bytes: Uint8Array;
}

function Run({ bytes, filename, contentType }: RunProps) {
  const loaded = useModelData(bytes, filename);
  const [failure, setFailure] = useState<ModelFailure | null>(null);
  const card = (reason: string) => (
    <GenericPreview filename={filename} contentType={contentType} reason={reason} />
  );
  if (failure) return card(modelReason(failure));
  if (loaded.status === 'working') return <PreviewLoading />;
  if (loaded.status === 'failed') return card(loaded.reason);
  return <ModelCanvas payload={loaded.payload} filename={filename} onFailure={setFailure} />;
}

/**
 * A 3D model (`.stl`, `.obj`, `.glb`): one GET, then the file is read in a worker (STL and OBJ) or
 * checked and handed to the glTF loader (GLB), and drawn with three.js, which loads only for these
 * files. Rotate, zoom and reset by mouse, touch, keys and buttons. Anything that fails is the card.
 */
export function ModelPreview({ url, filename, contentType, onGone }: ViewerProps) {
  const body = useLoadBody(url, 'bytes', onGone);
  const card = (reason: string) => (
    <GenericPreview filename={filename} contentType={contentType} reason={reason} />
  );
  if (body.status === 'loading') return <PreviewLoading />;
  if (body.status === 'failed') return card(body.reason);
  if (body.data.length > MAX_MODEL_BYTES) return card(TOO_BIG);
  return <Run bytes={body.data} filename={filename} contentType={contentType} />;
}
