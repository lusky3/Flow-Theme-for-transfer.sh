// 3D models for the end-to-end tests, written here so that no binary files are kept in the
// repository: small ones that look like something, a couple that are close to the 25 MB cap, and
// GLB files that are a few hundred bytes long and ask for gigabytes.

/** The twelve triangles of a cube of the given side, as `[ax, ay, az, bx, ...]` corners. */
function cubeTriangles(side = 1) {
  const s = side / 2;
  const corners = [
    [-s, -s, -s],
    [s, -s, -s],
    [s, s, -s],
    [-s, s, -s],
    [-s, -s, s],
    [s, -s, s],
    [s, s, s],
    [-s, s, s],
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
  return faces.map((face) => face.flatMap((i) => corners[i]));
}

/** A binary STL of triangles (each nine numbers). */
export function binaryStl(triangles) {
  const out = Buffer.alloc(84 + triangles.length * 50);
  out.write('flow test model', 0, 'latin1');
  out.writeUInt32LE(triangles.length, 80);
  triangles.forEach((triangle, i) => {
    triangle.forEach((value, j) => out.writeFloatLE(value, 84 + i * 50 + 12 + j * 4));
  });
  return out;
}

export const cubeBinaryStl = () => binaryStl(cubeTriangles(2));

export function cubeAsciiStl() {
  const facets = cubeTriangles(2).map((t) => {
    const vertices = [0, 3, 6].map((at) => `      vertex ${t[at]} ${t[at + 1]} ${t[at + 2]}`);
    return `  facet normal 0 0 0\n    outer loop\n${vertices.join('\n')}\n    endloop\n  endfacet`;
  });
  return Buffer.from(`solid cube\n${facets.join('\n')}\nendsolid cube\n`);
}

/** An OBJ cube, with a material file that must never be asked for. */
export function cubeObj() {
  const corners = [
    [-1, -1, -1],
    [1, -1, -1],
    [1, 1, -1],
    [-1, 1, -1],
    [-1, -1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-1, 1, 1],
  ];
  const quads = [
    [1, 4, 3, 2],
    [5, 6, 7, 8],
    [1, 2, 6, 5],
    [3, 4, 8, 7],
    [2, 3, 7, 6],
    [4, 1, 5, 8],
  ];
  return Buffer.from(
    [
      '# a cube',
      'mtllib cube-material.mtl',
      'usemtl red',
      ...corners.map((c) => `v ${c.join(' ')}`),
      ...quads.map((q) => `f ${q.join(' ')}`),
      '',
    ].join('\n')
  );
}

/** A grid of small triangles, as a hill: `side` by `side` vertices. */
function hill(side) {
  const height = (x, y) => 20 * Math.sin(x / 40) * Math.cos(y / 55) + 3 * Math.sin((x + y) / 7);
  const vertex = (x, y) => [x, y, height(x, y)];
  return { vertex, side };
}

/** A binary STL just under 25 MB: a hill of about 520,000 triangles. */
export function bigBinaryStl() {
  const { vertex } = hill(0);
  const count = 520_000;
  const side = Math.ceil(Math.sqrt(count / 2)) + 1;
  const out = Buffer.alloc(84 + count * 50);
  out.writeUInt32LE(count, 80);
  let n = 0;
  const put = (...points) => {
    if (n >= count) return;
    points.flat().forEach((value, j) => out.writeFloatLE(value, 84 + n * 50 + 12 + j * 4));
    n++;
  };
  for (let y = 0; y < side - 1 && n < count; y++) {
    for (let x = 0; x < side - 1 && n < count; x++) {
      put(vertex(x, y), vertex(x + 1, y), vertex(x, y + 1));
      put(vertex(x + 1, y), vertex(x + 1, y + 1), vertex(x, y + 1));
    }
  }
  return out;
}

/** An OBJ close to 25 MB: a hill of 575 by 575 vertices, about 660,000 triangles. */
export function bigObj(side = 575) {
  const { vertex } = hill(side);
  const lines = [];
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      lines.push(
        `v ${vertex(x, y)
          .map((n) => n.toFixed(6))
          .join(' ')}`
      );
    }
  }
  for (let y = 0; y < side - 1; y++) {
    for (let x = 0; x < side - 1; x++) {
      const a = y * side + x + 1;
      lines.push(`f ${a} ${a + 1} ${a + side}`, `f ${a + 1} ${a + side + 1} ${a + side}`);
    }
  }
  return Buffer.from(`${lines.join('\n')}\n`);
}

/** A GLB of the given JSON (an object) and binary chunk. */
export function glb(json, bin = Buffer.alloc(0)) {
  const text = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const binChunk = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const total = 12 + 8 + jsonChunk.length + (bin.length ? 8 + binChunk.length : 0);
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonChunk.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonChunk.copy(out, 20);
  if (bin.length) {
    const at = 20 + jsonChunk.length;
    out.writeUInt32LE(binChunk.length, at);
    out.writeUInt32LE(0x004e4942, at + 4);
    binChunk.copy(out, at + 8);
  }
  return out;
}

/** The binary data and JSON parts of a mesh of triangles (nine numbers each), indexed. */
function meshParts(triangles) {
  const positions = Buffer.alloc(triangles.length * 36);
  triangles.forEach((t, i) => t.forEach((v, j) => positions.writeFloatLE(v, i * 36 + j * 4)));
  return positions;
}

/** A GLB with a cube (twelve triangles, unindexed), one node and one scene. */
export function cubeGlb(extra = {}) {
  const triangles = cubeTriangles(2);
  const bin = meshParts(triangles);
  return glb(
    {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      materials: [],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: triangles.length * 3,
          type: 'VEC3',
          min: [-1, -1, -1],
          max: [1, 1, 1],
        },
      ],
      bufferViews: [{ buffer: 0, byteLength: bin.length }],
      buffers: [{ byteLength: bin.length }],
      ...extra,
    },
    bin
  );
}

/** A GLB the size of a text message that asks for an accessor of four billion vertices. */
export function hugeAccessorGlb() {
  const model = JSON.parse(JSON.stringify(readJson(cubeGlb())));
  model.accessors[0].count = 4_000_000_000;
  return glb(model, meshParts(cubeTriangles(2)));
}

/** A GLB whose one mesh is reached a million times: 1,000 children of 1,000 children. */
export function reusedMeshGlb() {
  const model = readJson(cubeGlb());
  model.scenes = [{ nodes: [0] }];
  model.nodes = [
    { children: Array.from({ length: 1000 }, () => 1) },
    { children: Array.from({ length: 1000 }, () => 2) },
    { mesh: 0 },
  ];
  return glb(model, meshParts(cubeTriangles(2)));
}

/** A GLB whose one mesh has `count` primitives that all draw the same cube. */
export function manyPrimitivesGlb(count) {
  const model = readJson(cubeGlb());
  model.meshes = [
    { primitives: Array.from({ length: count }, () => ({ attributes: { POSITION: 0 } })) },
  ];
  return glb(model, meshParts(cubeTriangles(2)));
}

/** A GLB of `count` nodes that reuse one mesh of `primitives` primitives, all in the same place, so every part covers the picture. */
export function reusedNodesGlb(count, primitives = 1) {
  const model = readJson(cubeGlb());
  model.meshes = [
    { primitives: Array.from({ length: primitives }, () => ({ attributes: { POSITION: 0 } })) },
  ];
  model.nodes = [
    { children: Array.from({ length: count }, (_, i) => i + 1) },
    ...Array.from({ length: count }, () => ({ mesh: 0 })),
  ];
  return glb(model, meshParts(cubeTriangles(2)));
}

/** A GLB of `count` nodes that reuse one mesh, set out on a flat grid, so that each part covers little of the picture. */
export function spreadNodesGlb(count) {
  const model = readJson(cubeGlb());
  const side = Math.ceil(Math.sqrt(count));
  model.nodes = [
    { children: Array.from({ length: count }, (_, i) => i + 1) },
    ...Array.from({ length: count }, (_, i) => ({
      mesh: 0,
      translation: [(i % side) * 3, Math.floor(i / side) * 3, 0],
    })),
  ];
  return glb(model, meshParts(cubeTriangles(2)));
}

/** A GLB that needs Draco. */
export function dracoGlb() {
  const model = readJson(cubeGlb());
  model.extensionsUsed = ['KHR_draco_mesh_compression'];
  model.extensionsRequired = ['KHR_draco_mesh_compression'];
  return glb(model, meshParts(cubeTriangles(2)));
}

/** A GLB whose buffer is a file next to it, and one whose picture is. */
export function externalGlb() {
  const model = readJson(cubeGlb());
  model.buffers = [{ byteLength: 432, uri: 'cube.bin' }];
  return glb(model);
}

function readJson(file) {
  const length = file.readUInt32LE(12);
  return JSON.parse(file.subarray(20, 20 + length).toString('utf8'));
}

const UNIT_CUBE = (() => {
  const faces = [
    [
      [-1, 0, 0],
      [
        [-1, -1, -1],
        [-1, 1, -1],
        [-1, 1, 1],
        [-1, -1, 1],
      ],
    ],
    [
      [1, 0, 0],
      [
        [1, -1, -1],
        [1, -1, 1],
        [1, 1, 1],
        [1, 1, -1],
      ],
    ],
    [
      [0, -1, 0],
      [
        [-1, -1, -1],
        [-1, -1, 1],
        [1, -1, 1],
        [1, -1, -1],
      ],
    ],
    [
      [0, 1, 0],
      [
        [-1, 1, -1],
        [1, 1, -1],
        [1, 1, 1],
        [-1, 1, 1],
      ],
    ],
    [
      [0, 0, -1],
      [
        [-1, -1, -1],
        [1, -1, -1],
        [1, 1, -1],
        [-1, 1, -1],
      ],
    ],
    [
      [0, 0, 1],
      [
        [-1, -1, 1],
        [-1, 1, 1],
        [1, 1, 1],
        [1, -1, 1],
      ],
    ],
  ];
  const data = [];
  for (const [, quad] of faces)
    for (const i of [0, 1, 2, 0, 2, 3]) data.push(...quad.map((_, k) => quad[i][k] / 2));
  const normals = [];
  for (const [normal] of faces) for (let i = 0; i < 6; i++) normals.push(...normal);
  return { data, normals };
})();

/**
 * A GLB that looks like a real assembly, not random parts: a lattice of long thin beams along the
 * three axes, a bolt at each joint and a plate now and then, each part in its own sub-group inside a
 * group for its slab, so that the parts are nested two levels down. All parts share one cube mesh
 * and are shaped by the scale of their node.
 */
export function assemblyGlb(count) {
  const bin = Buffer.alloc(UNIT_CUBE.data.length * 8);
  UNIT_CUBE.data.forEach((v, i) => bin.writeFloatLE(v, i * 4));
  UNIT_CUBE.normals.forEach((v, i) => bin.writeFloatLE(v, UNIT_CUBE.data.length * 4 + i * 4));
  const nodes = [{ children: [] }];
  const parts = [];
  const side = Math.max(2, Math.ceil(Math.cbrt(count / 4)));
  outer: for (let i = 0; i < side; i++) {
    for (let j = 0; j < side; j++) {
      for (let k = 0; k < side; k++) {
        const at = [i, j, k];
        const part = (scale, centre) => ({
          mesh: 0,
          scale,
          translation: centre.map((v, n) => v - at[n]),
        });
        parts.push([i, part([1, 0.05, 0.05], [i + 0.5, j, k])]);
        parts.push([i, part([0.05, 1, 0.05], [i, j + 0.5, k])]);
        parts.push([i, part([0.05, 0.05, 1], [i, j, k + 0.5])]);
        parts.push([i, part([0.14, 0.14, 0.14], [i, j, k])]);
        if ((i + j + k) % 3 === 0)
          parts.push([i, part([0.9, 0.9, 0.02], [i + 0.5, j + 0.5, k + 0.02])]);
        if (parts.length >= count) break outer;
      }
    }
  }
  const slabs = new Map();
  for (const [i, spec] of parts.slice(0, count)) {
    if (!slabs.has(i)) {
      nodes[0].children.push(nodes.length);
      slabs.set(i, nodes.length);
      nodes.push({ children: [], translation: [i, 0, 0] });
    }
    const group = nodes.length;
    nodes.push({ children: [group + 1] });
    nodes.push(spec);
    nodes[slabs.get(i)].children.push(group);
  }
  return glb(
    {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes,
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 } }] }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 36,
          type: 'VEC3',
          min: [-0.5, -0.5, -0.5],
          max: [0.5, 0.5, 0.5],
        },
        { bufferView: 1, componentType: 5126, count: 36, type: 'VEC3' },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 432 },
        { buffer: 0, byteOffset: 432, byteLength: 432 },
      ],
      buffers: [{ byteLength: 864 }],
    },
    bin
  );
}
