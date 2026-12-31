import { MAX_TRIANGLES, ModelError } from './errors';
import { imageSize } from './pictureSize';

/** What the checks of a GLB found. */
export interface GlbReport {
  /** Triangles in the scene, counted with every reuse of a mesh. */
  readonly triangles: number;
}

/** Limits on what a GLB may ask for, however small the file is. */
export const GLB_LIMITS = {
  /** Bytes of all accessors together, as the memory they ask for. */
  accessorBytes: 256 * 1024 * 1024,
  nodes: 50_000,
  meshes: 10_000,
  /** Accessors, buffer views, materials, textures and the like, each. */
  items: 100_000,
  images: 32,
  /** Pixels of all embedded pictures together. */
  pixels: 64 * 1024 * 1024,
  /** Primitives of one mesh. Each is drawn on its own, so each costs a draw call however few triangles it has. */
  primitives: 5_000,
  /**
   * Parts drawn in the whole scene: the primitives of every mesh, counted once for every reuse of the
   * mesh. Every part costs the page time on every drawing, however few pixels it covers: the setup of
   * each part is done on the page's own thread. Measured in Chromium on a software renderer, a
   * scene of 49,000 parts blocked the page for 0.8 to 2.9 seconds on each redraw (spread out) and
   * for more than 5 seconds (stacked), and stacked scenes of 15,000 parts and more sometimes did not
   * answer at all. At 10,000 parts a redraw blocks for up to 0.4 seconds when they are spread out, and
   * for a little over a second when they are all piled up in one place and seen from inside.
   */
  parts: 10_000,
  /** Nodes that are visited from the scene, counting a node once for every way to reach it. */
  visits: 200_000,
} as const;

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

/** The extensions of glTF that the loader can read without a decoder (Draco, Meshopt and Basis need one). */
export const SUPPORTED_EXTENSIONS: ReadonlySet<string> = new Set([
  'KHR_lights_punctual',
  'KHR_materials_clearcoat',
  'KHR_materials_diffuse_roughness',
  'KHR_materials_dispersion',
  'KHR_materials_ior',
  'KHR_materials_sheen',
  'KHR_materials_specular',
  'KHR_materials_transmission',
  'KHR_materials_iridescence',
  'KHR_materials_anisotropy',
  'KHR_materials_unlit',
  'KHR_materials_volume',
  'KHR_texture_transform',
  'KHR_mesh_quantization',
  'KHR_materials_emissive_strength',
  'EXT_materials_bump',
  'EXT_texture_webp',
  'EXT_texture_avif',
  'EXT_mesh_gpu_instancing',
]);

type Json = Record<string, unknown>;

const damaged = (what: string): ModelError => new ModelError('damaged', what);

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A list of the JSON, or an empty one when it has none. */
function listOf(json: Json, key: string): readonly unknown[] {
  const value = json[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw damaged(`${key} is not a list`);
  return value;
}

/** An item of a list as an object. */
function item(list: readonly unknown[], index: unknown, what: string): Json {
  const found = typeof index === 'number' ? list[index] : undefined;
  if (!isObject(found)) throw damaged(`${what} ${String(index)} does not exist`);
  return found;
}

/** The JSON of a GLB, and where its binary data is. */
interface Container {
  readonly json: Json;
  /** The binary chunk, or an empty array when there is none. */
  readonly bin: Uint8Array;
}

/** The JSON object in some bytes. */
function parseJson(bytes: Uint8Array): Json {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch {
    throw damaged('the JSON cannot be read');
  }
  if (!isObject(json)) throw damaged('the JSON is not an object');
  return json;
}

/** Splits a GLB into its JSON and its binary chunk, checking the lengths it states against the file. */
function readContainer(bytes: Uint8Array): Container {
  if (bytes.length < 20) throw damaged('too short');
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.getUint32(0, true) !== GLB_MAGIC) throw damaged('not a GLB');
  if (data.getUint32(4, true) !== 2) throw damaged('only version 2 is read');
  const total = data.getUint32(8, true);
  if (total > bytes.length) throw damaged('cut short');
  const jsonLength = data.getUint32(12, true);
  if (data.getUint32(16, true) !== JSON_CHUNK || 20 + jsonLength > total) {
    throw damaged('the JSON chunk is missing or too long');
  }
  const json = parseJson(bytes.subarray(20, 20 + jsonLength));
  return { json, bin: binChunk(data, bytes, 20 + jsonLength, total) };
}

/** The binary chunk that follows the JSON, or none. */
function binChunk(data: DataView, bytes: Uint8Array, at: number, total: number): Uint8Array {
  if (at + 8 > total) return new Uint8Array(0);
  const length = data.getUint32(at, true);
  if (data.getUint32(at + 4, true) !== BIN_CHUNK || at + 8 + length > total) {
    throw damaged('the binary chunk is damaged');
  }
  return bytes.subarray(at + 8, at + 8 + length);
}

/** Refuses an extension the file needs that cannot be read here. */
function checkExtensions(json: Json): void {
  for (const name of listOf(json, 'extensionsRequired')) {
    if (typeof name !== 'string') throw damaged('extension names are text');
    if (!SUPPORTED_EXTENSIONS.has(name)) throw new ModelError('extension', 'not supported', name);
  }
}

/** Refuses anything the model names outside itself: a `uri` of a buffer or a picture. */
function checkReferences(json: Json): void {
  for (const key of ['buffers', 'images']) {
    for (const entry of listOf(json, key)) {
      const uri = isObject(entry) ? entry.uri : undefined;
      if (uri === undefined) continue;
      const embedded = typeof uri === 'string' && /^\s*data:/i.test(uri);
      throw new ModelError('external', 'refers to something outside', embedded ? 'data' : 'file');
    }
  }
}

/** Refuses a file that has more of something than is allowed, however small the file. */
function checkCounts(json: Json): void {
  const limit = (key: string, max: number) => {
    if (listOf(json, key).length > max) throw new ModelError('too-complex', `too many ${key}`);
  };
  limit('nodes', GLB_LIMITS.nodes);
  limit('meshes', GLB_LIMITS.meshes);
  limit('images', GLB_LIMITS.images);
  for (const mesh of listOf(json, 'meshes')) {
    if (isObject(mesh) && listOf(mesh, 'primitives').length > GLB_LIMITS.primitives) {
      throw new ModelError('too-complex', 'too many primitives in a mesh');
    }
  }
  for (const key of ['accessors', 'bufferViews', 'materials', 'textures', 'skins', 'animations']) {
    limit(key, GLB_LIMITS.items);
  }
}

const COMPONENT_BYTES = new Map<number, number>([
  [5120, 1],
  [5121, 1],
  [5122, 2],
  [5123, 2],
  [5125, 4],
  [5126, 4],
]);
const TYPE_SIZES = new Map<string, number>([
  ['SCALAR', 1],
  ['VEC2', 2],
  ['VEC3', 3],
  ['VEC4', 4],
  ['MAT2', 4],
  ['MAT3', 9],
  ['MAT4', 16],
]);

/** The count and the memory of one accessor, or a refusal when it is not valid. */
function accessorSize(accessor: unknown): { count: number; bytes: number } {
  if (!isObject(accessor)) throw damaged('an accessor is not an object');
  const count = accessor.count;
  const component = COMPONENT_BYTES.get(accessor.componentType as number);
  const size = TYPE_SIZES.get(accessor.type as string);
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || !component || !size) {
    throw damaged('an accessor is not valid');
  }
  return { count, bytes: count * component * size };
}

/** The number of elements of each accessor, after the memory they ask for has been added up and found acceptable. */
function checkAccessors(json: Json): number[] {
  const counts: number[] = [];
  let bytes = 0;
  for (const accessor of listOf(json, 'accessors')) {
    const size = accessorSize(accessor);
    bytes += size.bytes;
    if (bytes > GLB_LIMITS.accessorBytes) {
      throw new ModelError('too-complex', 'the accessors ask for too much memory');
    }
    counts.push(size.count);
  }
  return counts;
}

const TRIANGLES = 4;
const STRIP = 5;
const FAN = 6;

/** The triangles of one primitive for the number of elements it draws. */
function drawnTriangles(mode: unknown, count: number): number {
  if (mode === STRIP || mode === FAN) return Math.max(0, count - 2);
  return mode === TRIANGLES ? Math.floor(count / 3) : 0;
}

/** The number of elements a primitive draws (its indices, or else its positions), or null when it names none. */
function drawnElements(entry: Json, accessors: readonly number[]): number | null {
  const attributes = isObject(entry.attributes) ? entry.attributes : {};
  const source = entry.indices ?? attributes.POSITION;
  if (source === undefined) return null;
  const count = typeof source === 'number' ? accessors[source] : undefined;
  if (count === undefined) throw damaged('a primitive names an accessor that does not exist');
  return count;
}

/** What one mesh draws once: its triangles and its parts (one for each primitive). */
interface MeshCost {
  readonly triangles: number;
  readonly parts: number;
}

function meshCost(mesh: Json, accessors: readonly number[]): MeshCost {
  let triangles = 0;
  const primitives = listOf(mesh, 'primitives');
  for (const entry of primitives) {
    if (!isObject(entry)) throw damaged('a primitive is not an object');
    const count = drawnElements(entry, accessors);
    if (count !== null) triangles += drawnTriangles(entry.mode ?? TRIANGLES, count);
  }
  return { triangles, parts: primitives.length };
}

/** How many copies of its mesh a node draws: one, or the count of an instancing extension. */
function instancesOf(node: Json, accessors: readonly number[]): number {
  const extensions = isObject(node.extensions) ? node.extensions : {};
  const instancing = extensions.EXT_mesh_gpu_instancing;
  if (!isObject(instancing)) return 1;
  const attributes = isObject(instancing.attributes) ? instancing.attributes : {};
  const first = Object.values(attributes)[0];
  const count = typeof first === 'number' ? accessors[first] : undefined;
  if (count === undefined) throw damaged('instancing names an accessor that does not exist');
  return count;
}

/**
 * Triangles of the scene that is shown, counted once for every way a node is reached, so that a mesh
 * used a million times is a million meshes. Every part is drawn on its own, and the time to draw
 * grows with the number of parts, so they are counted the same way. Stops as soon as the triangles,
 * the parts or the number of visits is over the limit.
 */
function sceneTriangles(json: Json, accessors: readonly number[]): number {
  const nodes = listOf(json, 'nodes');
  const meshes = listOf(json, 'meshes');
  const scene = item(listOf(json, 'scenes'), json.scene ?? 0, 'scene');
  const cache = new Map<number, MeshCost>();
  const stack: unknown[] = [...listOf(scene, 'nodes')];
  let visits = stack.length;
  let triangles = 0;
  let parts = 0;
  while (stack.length > 0) {
    const node = item(nodes, stack.pop(), 'node');
    visits += listOf(node, 'children').length;
    if (visits > GLB_LIMITS.visits) throw new ModelError('too-complex', 'too many nodes in use');
    stack.push(...listOf(node, 'children'));
    if (typeof node.mesh !== 'number') continue;
    let cost = cache.get(node.mesh);
    if (!cost) {
      cost = meshCost(item(meshes, node.mesh, 'mesh'), accessors);
      cache.set(node.mesh, cost);
    }
    const copies = instancesOf(node, accessors);
    parts += cost.parts * copies;
    if (parts > GLB_LIMITS.parts) throw new ModelError('too-complex', 'too many parts to draw');
    triangles += cost.triangles * copies;
    if (triangles > MAX_TRIANGLES) throw new ModelError('too-large', 'too many triangles');
  }
  return triangles;
}

/** The bytes of a buffer view of the binary chunk. */
function viewBytes(json: Json, bin: Uint8Array, index: unknown): Uint8Array {
  const view = item(listOf(json, 'bufferViews'), index, 'buffer view');
  const offset = typeof view.byteOffset === 'number' ? view.byteOffset : 0;
  const length = view.byteLength;
  if (
    view.buffer !== 0 ||
    typeof length !== 'number' ||
    offset < 0 ||
    offset + length > bin.length
  ) {
    throw damaged('a buffer view is outside the binary chunk');
  }
  return bin.subarray(offset, offset + length);
}

/** Checks the pictures inside the file: their number, their format and the pixels they would use. */
function checkPictures(json: Json, bin: Uint8Array): void {
  let pixels = 0;
  for (const image of listOf(json, 'images')) {
    if (!isObject(image)) throw damaged('a picture is not an object');
    const size = imageSize(viewBytes(json, bin, image.bufferView));
    if (!size) throw new ModelError('picture', 'a picture is not PNG, JPEG or WebP');
    pixels += size.width * size.height;
    if (pixels > GLB_LIMITS.pixels) throw new ModelError('picture', 'the pictures are too large');
  }
}

/**
 * Checks a GLB before the loader is given it, because a file of a few hundred bytes can ask for
 * gigabytes: the extensions it needs, anything it refers to outside itself, how many nodes, meshes and
 * pictures it has, the memory its accessors ask for, the triangles of the scene (counting every reuse
 * of a mesh) and the pixels of its pictures. Throws a `ModelError` that says why it is refused.
 */
export function inspectGlb(bytes: Uint8Array): GlbReport {
  const { json, bin } = readContainer(bytes);
  checkExtensions(json);
  checkReferences(json);
  checkCounts(json);
  const accessors = checkAccessors(json);
  const triangles = sceneTriangles(json, accessors);
  checkPictures(json, bin);
  if (triangles === 0) throw new ModelError('empty');
  return { triangles };
}
