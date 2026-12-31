export type ModelFormat = 'stl' | 'obj' | 'glb';

const BY_EXTENSION = new Map<string, ModelFormat>([
  ['stl', 'stl'],
  ['obj', 'obj'],
  ['glb', 'glb'],
]);

/** The kind of model a file is: by its name, or, for any other name, by how its bytes begin. Null when neither says. */
export function modelFormat(filename: string, bytes: Uint8Array): ModelFormat | null {
  const dot = filename.lastIndexOf('.');
  const named = dot === -1 ? undefined : BY_EXTENSION.get(filename.slice(dot + 1).toLowerCase());
  if (named) return named;
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 5));
  if (start === 'glTF\u0002') return 'glb';
  return start === 'solid' ? 'stl' : null;
}
