/** Small STL, OBJ and GLB files for the tests, built here so that no binary file is kept. */

export type Triangle = readonly number[];

/** The twelve triangles of a cube with sides of 2, nine numbers each. */
export function cubeTriangles(): Triangle[] {
  const c = [
    [-1, -1, -1],
    [1, -1, -1],
    [1, 1, -1],
    [-1, 1, -1],
    [-1, -1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-1, 1, 1],
  ];
  const faces = [
    [0, 2, 1],
    [0, 3, 2],
    [4, 5, 6],
    [4, 6, 7],
    [0, 1, 5],
    [0, 5, 4],
    [2, 3, 7],
    [2, 7, 6],
    [1, 2, 6],
    [1, 6, 5],
    [3, 0, 4],
    [3, 4, 7],
  ];
  return faces.map((f) => f.flatMap((i) => c[i]));
}

/** A binary STL. `declared` is the count the header states (by default the true one). */
export function binaryStl(triangles: readonly Triangle[], declared = triangles.length): Uint8Array {
  const out = new Uint8Array(84 + triangles.length * 50);
  const view = new DataView(out.buffer);
  view.setUint32(80, declared, true);
  triangles.forEach((t, i) => {
    t.forEach((v, j) => {
      view.setFloat32(84 + i * 50 + 12 + j * 4, v, true);
    });
  });
  return out;
}

export function asciiStl(triangles: readonly Triangle[]): Uint8Array {
  const facets = triangles.map((t) => {
    const v = [0, 3, 6].map((a) => `vertex ${t[a]} ${t[a + 1]} ${t[a + 2]}`);
    return `facet normal 0 0 0\nouter loop\n${v.join('\n')}\nendloop\nendfacet`;
  });
  return new TextEncoder().encode(`solid test\n${facets.join('\n')}\nendsolid test\n`);
}

type Json = Record<string, unknown>;

/** A GLB of a JSON object and a binary chunk. */
export function glb(json: unknown, bin: Uint8Array = new Uint8Array(0)): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(text.length / 4) * 4;
  const binLength = Math.ceil(bin.length / 4) * 4;
  const total = 20 + jsonLength + (bin.length ? 8 + binLength : 0);
  const out = new Uint8Array(total).fill(0x20);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  if (bin.length) {
    const at = 20 + jsonLength;
    view.setUint32(at, binLength, true);
    view.setUint32(at + 4, 0x004e4942, true);
    out.fill(0, at + 8, total);
    out.set(bin, at + 8);
  }
  return out;
}

/** The binary data of a cube: 36 corners as floats. */
export function cubeBin(): Uint8Array {
  const out = new Uint8Array(36 * 12);
  const view = new DataView(out.buffer);
  cubeTriangles().forEach((t, i) => {
    t.forEach((v, j) => {
      view.setFloat32(i * 36 + j * 4, v, true);
    });
  });
  return out;
}

/** The JSON of a GLB with a cube: one scene, one node, one mesh, one accessor. */
export function cubeJson(): Json {
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 36, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteLength: 432 }],
    buffers: [{ byteLength: 432 }],
  };
}

export const cubeGlb = (): Uint8Array => glb(cubeJson(), cubeBin());

/** A cube GLB with changes made to its JSON. */
export function cubeWith(change: (json: Json) => void): Uint8Array {
  const json = cubeJson();
  change(json);
  return glb(json, cubeBin());
}

/** A PNG header that claims a size, as the start of a file. */
export function pngHeader(width: number, height: number): Uint8Array {
  const out = new Uint8Array(33);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(out.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return out;
}

/** A cube GLB with one embedded picture whose data is `picture`. */
export function cubeWithPicture(picture: Uint8Array, mimeType = 'image/png'): Uint8Array {
  const bin = new Uint8Array(432 + picture.length);
  bin.set(cubeBin());
  bin.set(picture, 432);
  const json = cubeJson();
  json.images = [{ bufferView: 1, mimeType }];
  json.bufferViews = [
    { buffer: 0, byteLength: 432 },
    { buffer: 0, byteOffset: 432, byteLength: picture.length },
  ];
  json.buffers = [{ byteLength: bin.length }];
  return glb(json, bin);
}
