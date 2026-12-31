/** Most triangles a model may have to be shown, counted with every reuse of a mesh. */
export const MAX_TRIANGLES = 2_000_000;

export type ModelFailure =
  | 'damaged'
  | 'empty'
  | 'too-large'
  | 'too-complex'
  | 'external'
  | 'extension'
  | 'picture'
  | 'timeout'
  | 'unsupported'
  | 'unavailable'
  | 'no-webgl'
  | 'context-lost';

export class ModelError extends Error {
  constructor(
    readonly code: ModelFailure,
    message: string = code,
    /** What the reason names, such as the extension that is not supported. */
    readonly detail: string = ''
  ) {
    super(message);
  }
}

const count = (n: number) => n.toLocaleString('en-US');

const REASONS = new Map<ModelFailure, (detail: string) => string>([
  ['empty', () => 'the file has no triangles to show.'],
  [
    'too-large',
    () =>
      `the model has more than ${count(MAX_TRIANGLES)} triangles, which is more than is shown here.`,
  ],
  [
    'too-complex',
    () => 'the model asks for more memory or more parts than is allowed here, so it is not opened.',
  ],
  [
    'external',
    (detail) =>
      detail === 'data'
        ? 'the model keeps its data in text addresses instead of inside the file, which is not shown here.'
        : 'the model needs files outside it (textures or buffers), which are never loaded here.',
  ],
  [
    'extension',
    (detail) =>
      `the model needs ${detail || 'an extension'}, which this viewer does not support (it cannot decompress Draco, Meshopt or Basis data).`,
  ],
  [
    'picture',
    () => 'a picture in the model is in a format that is not supported, or is too large.',
  ],
  ['timeout', () => 'showing this model took too long.'],
  ['unsupported', () => 'this browser cannot show this kind of file.'],
  ['unavailable', () => 'the 3D viewer could not be loaded.'],
  ['no-webgl', () => 'this browser cannot draw 3D graphics (WebGL is not available).'],
  ['context-lost', () => 'the browser stopped the 3D graphics for this page.'],
]);

/** What to tell a visitor who cannot see the model, as the end of "Preview not available: ...". */
export function modelReason(code: ModelFailure, detail = ''): string {
  return (
    REASONS.get(code)?.(detail) ?? 'the file is damaged or is not a 3D model this viewer can show.'
  );
}

/** The reason a failure carries, or `damaged` for an error of any other kind. */
export function failureOf(error: unknown): ModelError {
  if (error instanceof ModelError) return error;
  const code = error instanceof Error && 'code' in error ? String(error.code) : '';
  return code === 'timeout' || code === 'unsupported' || code === 'unavailable'
    ? new ModelError(code)
    : new ModelError('damaged');
}
