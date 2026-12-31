import { describe, expect, it } from 'vitest';
import {
  cubeBin,
  cubeGlb,
  cubeJson,
  cubeWith,
  cubeWithPicture,
  glb,
  pngHeader,
} from '../../test/modelFiles';
import { ModelError, modelReason } from './errors';
import { GLB_LIMITS, inspectGlb } from './glb';

type Json = Record<string, unknown>;
const many = (n: number) => Array.from({ length: n }, () => ({}));

function refusal(file: Uint8Array): ModelError {
  try {
    inspectGlb(file);
  } catch (error) {
    if (error instanceof ModelError) return error;
    throw error;
  }
  throw new Error('the file was accepted');
}

const code = (file: Uint8Array) => refusal(file).code;

const reusedNodes = (count: number) => {
  const list: Json[] = [{ children: Array.from({ length: count }, (_, i) => i + 1) }];
  for (let i = 0; i < count; i++) list.push({ mesh: 0 });
  return list;
};

describe('inspectGlb: what is accepted', () => {
  it('counts the triangles of a cube', () => {
    expect(inspectGlb(cubeGlb())).toEqual({ triangles: 12 });
  });

  it('counts indexed triangles, strips and fans, and leaves lines and points out', () => {
    const file = cubeWith((json) => {
      json.accessors = [
        { componentType: 5126, count: 36, type: 'VEC3' },
        { componentType: 5123, count: 30, type: 'SCALAR' },
        { componentType: 5123, count: 10, type: 'SCALAR' },
      ];
      json.meshes = [
        {
          primitives: [
            { attributes: { POSITION: 0 }, indices: 1 },
            { attributes: { POSITION: 0 }, indices: 2, mode: 5 },
            { attributes: { POSITION: 0 }, indices: 2, mode: 6 },
            { attributes: { POSITION: 0 }, mode: 1 },
            { attributes: { POSITION: 0 }, mode: 0 },
          ],
        },
      ];
    });
    expect(inspectGlb(file).triangles).toBe(10 + 8 + 8);
  });

  it('counts a mesh once for every node that uses it', () => {
    const file = cubeWith((json) => {
      json.scenes = [{ nodes: [0, 1] }];
      json.nodes = [{ mesh: 0, children: [2] }, { mesh: 0 }, { mesh: 0 }];
    });
    expect(inspectGlb(file).triangles).toBe(36);
  });

  it('counts instances of a mesh that the instancing extension asks for', () => {
    const file = cubeWith((json) => {
      (json.accessors as Json[]).push({ componentType: 5126, count: 5, type: 'VEC3' });
      json.nodes = [
        { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } },
      ];
    });
    expect(inspectGlb(file).triangles).toBe(60);
  });

  it('accepts extensions the loader reads, and a picture of a fair size', () => {
    const file = cubeWith((json) => {
      json.extensionsRequired = ['KHR_materials_unlit', 'KHR_texture_transform'];
    });
    expect(inspectGlb(file).triangles).toBe(12);
    expect(inspectGlb(cubeWithPicture(pngHeader(2048, 2048))).triangles).toBe(12);
  });
});

describe('inspectGlb: a tiny file that asks for too much', () => {
  it('refuses an accessor that asks for billions of elements', () => {
    const file = cubeWith((json) => {
      (json.accessors as Json[])[0].count = 4_000_000_000;
    });
    expect(file.length).toBeLessThan(1000);
    expect(code(file)).toBe('too-complex');
  });

  it('adds up all the accessors, not one', () => {
    const file = cubeWith((json) => {
      json.accessors = Array.from({ length: 10 }, () => ({
        componentType: 5126,
        count: 1_000_000,
        type: 'MAT4',
      }));
    });
    expect(code(file)).toBe('too-complex');
  });

  it('refuses an accessor that is not valid', () => {
    for (const bad of [
      { componentType: 5126, count: -1, type: 'VEC3' },
      { componentType: 5126, count: 1.5, type: 'VEC3' },
      { componentType: 5126, count: '3', type: 'VEC3' },
      { componentType: 1, count: 3, type: 'VEC3' },
      { componentType: 5126, count: 3, type: 'VEC9' },
      'not an object',
    ]) {
      expect(code(cubeWith((json) => (json.accessors = [bad])))).toBe('damaged');
    }
  });

  it('refuses a mesh that is reached a million times, at once', () => {
    const file = cubeWith((json) => {
      json.nodes = [
        { children: Array.from({ length: 1000 }, () => 1) },
        { children: Array.from({ length: 1000 }, () => 2) },
        { mesh: 0 },
      ];
    });
    expect(file.length).toBeLessThan(10_000);
    // a million reuses of one part
    expect(code(file)).toBe('too-complex');
  });

  it('refuses triangles over the limit, counted with every reuse', () => {
    const file = cubeWith((json) => {
      json.accessors = [{ componentType: 5126, count: 3_000_000, type: 'VEC3' }];
      json.scenes = [{ nodes: [0, 1, 2] }];
      json.nodes = [{ mesh: 0 }, { mesh: 0 }, { mesh: 0 }];
    });
    expect(code(file)).toBe('too-large');
    expect(modelReason('too-large')).toMatch(/more than 2,000,000 triangles/);
  });

  it('refuses a mesh with too many primitives, at once, though they share one accessor', () => {
    const file = cubeWith((json) => {
      json.meshes = [
        { primitives: Array.from({ length: 10_000 }, () => ({ attributes: { POSITION: 0 } })) },
      ];
    });
    expect(code(file)).toBe('too-complex');
    expect(modelReason('too-complex')).toMatch(/more memory or more parts/);
  });

  it('counts the parts of the whole scene with every reuse of a mesh', () => {
    const reuse = (primitives: number, copies: number) =>
      cubeWith((json) => {
        json.meshes = [
          {
            primitives: Array.from({ length: primitives }, () => ({ attributes: { POSITION: 0 } })),
          },
        ];
        json.nodes = [
          { children: Array.from({ length: copies }, (_, i) => i + 1) },
          ...many(copies),
        ];
        for (let i = 1; i <= copies; i++) (json.nodes as Json[])[i].mesh = 0;
      });
    // 100 reuses of 100 parts is exactly the limit of 10,000
    expect(inspectGlb(reuse(100, 100)).triangles).toBe(100 * 100 * 12);
    expect(code(reuse(100, 101))).toBe('too-complex');
  });

  it('keeps 3,000 separate parts and the 10,000 nodes that reuse one mesh, and refuses one more', () => {
    const three = cubeWith((json) => (json.nodes = reusedNodes(3000)));
    expect(inspectGlb(three).triangles).toBe(3000 * 12);
    expect(GLB_LIMITS.parts).toBe(10_000);
    const most = cubeWith((json) => (json.nodes = reusedNodes(10_000)));
    expect(inspectGlb(most).triangles).toBe(10_000 * 12);
    expect(code(cubeWith((json) => (json.nodes = reusedNodes(10_001))))).toBe('too-complex');
    // the limit that held before: 49,000 parts is over it
    expect(code(cubeWith((json) => (json.nodes = reusedNodes(49_000))))).toBe('too-complex');
  });

  it('accepts a mesh of 5,000 primitives and refuses one of 5,001', () => {
    const primitives = (count: number) =>
      cubeWith((json) => {
        json.meshes = [
          { primitives: Array.from({ length: count }, () => ({ attributes: { POSITION: 0 } })) },
        ];
      });
    expect(inspectGlb(primitives(5000)).triangles).toBe(5000 * 12);
    expect(code(primitives(5001))).toBe('too-complex');
  });

  it('refuses a scene just over the limit of parts, counted with the copies of an instancing extension', () => {
    const file = cubeWith((json) => {
      json.accessors = [
        ...(json.accessors as Json[]),
        { componentType: 5126, count: 10_001, type: 'VEC3' },
      ];
      json.nodes = [
        { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } },
      ];
    });
    expect(code(file)).toBe('too-complex');
  });

  it('stops a scene that contains itself', () => {
    const file = cubeWith((json) => {
      json.nodes = [{ children: [0, 0] }];
    });
    expect(code(file)).toBe('too-complex');
  });

  it('refuses too many nodes, meshes, pictures and other parts', () => {
    expect(code(cubeWith((json) => (json.nodes = many(GLB_LIMITS.nodes + 1))))).toBe('too-complex');
    expect(code(cubeWith((json) => (json.meshes = many(GLB_LIMITS.meshes + 1))))).toBe(
      'too-complex'
    );
    expect(code(cubeWith((json) => (json.images = many(GLB_LIMITS.images + 1))))).toBe(
      'too-complex'
    );
    expect(code(cubeWith((json) => (json.materials = many(GLB_LIMITS.items + 1))))).toBe(
      'too-complex'
    );
  });

  it('refuses pictures that claim too many pixels, whatever the size of the file', () => {
    const file = cubeWithPicture(pngHeader(65_535, 65_535));
    expect(file.length).toBeLessThan(1000);
    expect(code(file)).toBe('picture');
  });

  it('adds up the pixels of all the pictures', () => {
    const bin = new Uint8Array(432 + 33);
    bin.set(cubeBin());
    bin.set(pngHeader(4096, 4096), 432);
    const json = cubeJson();
    json.images = Array.from({ length: 5 }, () => ({ bufferView: 1 }));
    json.bufferViews = [
      { buffer: 0, byteLength: 432 },
      { buffer: 0, byteOffset: 432, byteLength: 33 },
    ];
    expect(code(glb(json, bin))).toBe('picture');
  });

  it('refuses a picture in a format that is not read, and one outside the buffer', () => {
    expect(code(cubeWithPicture(new Uint8Array(40)))).toBe('picture');
    const outside = cubeWith((json) => {
      json.images = [{ bufferView: 0 }];
      json.bufferViews = [{ buffer: 0, byteOffset: 400, byteLength: 400 }];
    });
    expect(code(outside)).toBe('damaged');
    const other = cubeWith((json) => {
      json.images = [{ bufferView: 0 }];
      json.bufferViews = [{ buffer: 1, byteLength: 40 }];
    });
    expect(code(other)).toBe('damaged');
  });
});

describe('inspectGlb: what the model names outside itself', () => {
  it('refuses a required extension that is not supported, and names it', () => {
    const file = cubeWith((json) => {
      json.extensionsRequired = ['KHR_draco_mesh_compression'];
    });
    const error = refusal(file);
    expect(error.code).toBe('extension');
    expect(error.detail).toBe('KHR_draco_mesh_compression');
    expect(modelReason('extension', error.detail)).toContain('KHR_draco_mesh_compression');
    expect(modelReason('extension', error.detail)).toMatch(/Draco/);
    expect(modelReason('extension')).toMatch(/an extension/);
    expect(code(cubeWith((json) => (json.extensionsRequired = [42])))).toBe('damaged');
  });

  it('refuses a buffer or a picture that is a file of its own', () => {
    const buffer = cubeWith((json) => {
      json.buffers = [{ byteLength: 432, uri: 'cube.bin' }];
    });
    const error = refusal(buffer);
    expect(error.code).toBe('external');
    expect(error.detail).toBe('file');
    expect(code(cubeWith((json) => (json.images = [{ uri: 'http://evil.example/t.png' }])))).toBe(
      'external'
    );
    expect(modelReason('external', 'file')).toMatch(/outside it/);
  });

  it('refuses a buffer or picture kept as a data address', () => {
    const file = cubeWith((json) => {
      json.buffers = [{ byteLength: 432, uri: 'data:application/octet-stream;base64,AAAA' }];
    });
    const error = refusal(file);
    expect(error.code).toBe('external');
    expect(error.detail).toBe('data');
    expect(modelReason('external', 'data')).toMatch(/text addresses/);
  });
});

describe('inspectGlb: damaged files', () => {
  it('refuses a file that is not a GLB, or is cut short', () => {
    expect(code(new Uint8Array(10))).toBe('damaged');
    expect(code(new Uint8Array(40))).toBe('damaged');
    expect(code(cubeGlb().subarray(0, 300))).toBe('damaged');
    const version = cubeGlb();
    new DataView(version.buffer).setUint32(4, 1, true);
    expect(code(version)).toBe('damaged');
    const chunk = cubeGlb();
    new DataView(chunk.buffer).setUint32(16, 0x12345678, true);
    expect(code(chunk)).toBe('damaged');
    const long = cubeGlb();
    new DataView(long.buffer).setUint32(12, 100_000, true);
    expect(code(long)).toBe('damaged');
  });

  it('refuses JSON that cannot be read or is not an object, and a bad binary chunk', () => {
    const broken = glb({});
    broken[24] = 0x7d;
    expect(code(broken)).toBe('damaged');
    expect(code(glb([1, 2]))).toBe('damaged');
    const bin = cubeGlb();
    const view = new DataView(bin.buffer);
    const at = 20 + view.getUint32(12, true);
    view.setUint32(at + 4, 0x11111111, true);
    expect(code(bin)).toBe('damaged');
    view.setUint32(at + 4, 0x004e4942, true);
    view.setUint32(at, 9_999_999, true);
    expect(code(bin)).toBe('damaged');
  });

  it('refuses lists that are not lists and references that lead nowhere', () => {
    expect(code(cubeWith((json) => (json.nodes = 'x')))).toBe('damaged');
    expect(code(cubeWith((json) => (json.scenes = [])))).toBe('damaged');
    expect(code(cubeWith((json) => (json.scenes = [{ nodes: [7] }])))).toBe('damaged');
    expect(code(cubeWith((json) => (json.nodes = [{ mesh: 4 }])))).toBe('damaged');
    expect(code(cubeWith((json) => (json.meshes = [{ primitives: [7] }])))).toBe('damaged');
    expect(
      code(cubeWith((json) => (json.meshes = [{ primitives: [{ attributes: { POSITION: 9 } }] }])))
    ).toBe('damaged');
    expect(
      code(cubeWith((json) => (json.meshes = [{ primitives: [{ attributes: {}, indices: 9 }] }])))
    ).toBe('damaged');
    expect(
      code(
        cubeWith((json) => {
          json.nodes = [
            { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { A: 9 } } } },
          ];
        })
      )
    ).toBe('damaged');
    expect(code(cubeWith((json) => (json.images = [3])))).toBe('damaged');
  });

  it('refuses a scene with nothing to draw', () => {
    expect(code(cubeWith((json) => (json.nodes = [{}])))).toBe('empty');
    expect(code(cubeWith((json) => (json.meshes = [{ primitives: [{ attributes: {} }] }])))).toBe(
      'empty'
    );
    expect(modelReason('empty')).toMatch(/no triangles/);
  });
});
