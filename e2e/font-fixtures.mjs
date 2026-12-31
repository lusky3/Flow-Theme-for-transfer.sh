// Fonts for the end-to-end tests, written here so that no binary files are kept in the repository.
// `ttf()` is a complete TrueType font of two glyphs (an empty one and a square for "A"), small
// enough to write by hand and complete enough that a browser accepts it. `woff()` wraps it in WOFF.
// A WOFF2 file needs Brotli, so the tests take one from the Inter package that the theme depends on.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const FAMILY = 'FlowTest';

function bytes(length, write) {
  const buffer = Buffer.alloc(length);
  write(buffer);
  return buffer;
}

const checksum = (data) => {
  let sum = 0;
  const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
  for (let i = 0; i < padded.length; i += 4) sum = (sum + padded.readUInt32BE(i)) >>> 0;
  return sum;
};

const head = () =>
  bytes(54, (b) => {
    b.writeUInt32BE(0x00010000, 0);
    b.writeUInt32BE(0x00010000, 4);
    b.writeUInt32BE(0x5f0f3cf5, 12);
    b.writeUInt16BE(0x000b, 16);
    b.writeUInt16BE(1000, 18);
    b.writeInt16BE(100, 36);
    b.writeInt16BE(500, 40);
    b.writeInt16BE(700, 42);
    b.writeUInt16BE(8, 46);
    b.writeInt16BE(2, 48);
  });

const hhea = () =>
  bytes(36, (b) => {
    b.writeUInt32BE(0x00010000, 0);
    b.writeInt16BE(800, 4);
    b.writeInt16BE(-200, 6);
    b.writeUInt16BE(600, 10);
    b.writeInt16BE(1, 18);
    b.writeUInt16BE(2, 34);
  });

const maxp = () =>
  bytes(32, (b) => {
    b.writeUInt32BE(0x00010000, 0);
    b.writeUInt16BE(2, 4);
    b.writeUInt16BE(4, 6);
    b.writeUInt16BE(1, 8);
    b.writeUInt16BE(2, 14);
  });

const hmtx = () =>
  bytes(8, (b) => {
    b.writeUInt16BE(600, 0);
    b.writeUInt16BE(600, 4);
    b.writeInt16BE(100, 6);
  });

const cmap = () =>
  bytes(12 + 32, (b) => {
    b.writeUInt16BE(1, 2);
    b.writeUInt16BE(3, 4);
    b.writeUInt16BE(1, 6);
    b.writeUInt32BE(12, 8);
    const at = 12;
    b.writeUInt16BE(4, at);
    b.writeUInt16BE(32, at + 2);
    b.writeUInt16BE(4, at + 6);
    b.writeUInt16BE(4, at + 8);
    b.writeUInt16BE(1, at + 10);
    b.writeUInt16BE(0, at + 12);
    b.writeUInt16BE(0x41, at + 14);
    b.writeUInt16BE(0xffff, at + 16);
    b.writeUInt16BE(0x41, at + 20);
    b.writeUInt16BE(0xffff, at + 22);
    b.writeUInt16BE((1 - 0x41) & 0xffff, at + 24);
    b.writeUInt16BE(1, at + 26);
  });

/** One square glyph: four points, no instructions. */
const glyf = () =>
  bytes(36, (b) => {
    b.writeInt16BE(1, 0);
    b.writeInt16BE(100, 2);
    b.writeInt16BE(0, 4);
    b.writeInt16BE(500, 6);
    b.writeInt16BE(700, 8);
    b.writeUInt16BE(3, 10);
    b.writeUInt16BE(0, 12);
    for (let i = 0; i < 4; i++) b.writeUInt8(1, 14 + i);
    [100, 400, 0, -400].forEach((dx, i) => b.writeInt16BE(dx, 18 + i * 2));
    [0, 0, 700, 0].forEach((dy, i) => b.writeInt16BE(dy, 26 + i * 2));
  });

const loca = (glyphLength) =>
  bytes(6, (b) => {
    b.writeUInt16BE(0, 0);
    b.writeUInt16BE(0, 2);
    b.writeUInt16BE(glyphLength / 2, 4);
  });

function name() {
  const strings = [
    [1, FAMILY],
    [2, 'Regular'],
    [3, `${FAMILY} 1.0`],
    [4, FAMILY],
    [5, 'Version 1.0'],
    [6, FAMILY],
  ].map(([id, text]) => [id, Buffer.from(text, 'utf16le').swap16()]);
  const header = 6 + strings.length * 12;
  const table = Buffer.alloc(header);
  table.writeUInt16BE(strings.length, 2);
  table.writeUInt16BE(header, 4);
  let offset = 0;
  strings.forEach(([id, data], i) => {
    const at = 6 + i * 12;
    table.writeUInt16BE(3, at);
    table.writeUInt16BE(1, at + 2);
    table.writeUInt16BE(0x409, at + 4);
    table.writeUInt16BE(id, at + 6);
    table.writeUInt16BE(data.length, at + 8);
    table.writeUInt16BE(offset, at + 10);
    offset += data.length;
  });
  return Buffer.concat([table, ...strings.map(([, data]) => data)]);
}

const os2 = () =>
  bytes(86, (b) => {
    b.writeUInt16BE(1, 0);
    b.writeInt16BE(600, 2);
    b.writeUInt16BE(400, 4);
    b.writeUInt16BE(5, 6);
    b.writeUInt32BE(1, 42);
    b.writeUInt16BE(0x40, 62);
    b.writeUInt16BE(0x41, 64);
    b.writeUInt16BE(0x41, 66);
    b.writeInt16BE(800, 68);
    b.writeInt16BE(-200, 70);
    b.writeUInt16BE(800, 74);
    b.writeUInt16BE(200, 76);
    b.writeUInt32BE(1, 78);
  });

const post = () =>
  bytes(32, (b) => {
    b.writeUInt32BE(0x00030000, 0);
    b.writeInt16BE(-100, 8);
    b.writeInt16BE(50, 10);
  });

/** The tables of the font, by tag. */
function tables() {
  const glyph = glyf();
  return new Map([
    ['OS/2', os2()],
    ['cmap', cmap()],
    ['glyf', glyph],
    ['head', head()],
    ['hhea', hhea()],
    ['hmtx', hmtx()],
    ['loca', loca(glyph.length)],
    ['maxp', maxp()],
    ['name', name()],
    ['post', post()],
  ]);
}

/** A TrueType font that draws a square for the letter A. */
export function ttf() {
  const list = [...tables()];
  const directory = 12 + list.length * 16;
  const pad = (data) => Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
  const header = Buffer.alloc(directory);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(list.length, 4);
  header.writeUInt16BE(128, 6);
  header.writeUInt16BE(3, 8);
  header.writeUInt16BE(list.length * 16 - 128, 10);
  let offset = directory;
  const body = [];
  list.forEach(([tag, data], i) => {
    const at = 12 + i * 16;
    header.write(tag, at, 'latin1');
    header.writeUInt32BE(checksum(data), at + 4);
    header.writeUInt32BE(offset, at + 8);
    header.writeUInt32BE(data.length, at + 12);
    body.push(pad(data));
    offset += pad(data).length;
  });
  return Buffer.concat([header, ...body]);
}

/** The same font as WOFF (each table packed with zlib). */
export function woff() {
  const list = [...tables()];
  const packed = list.map(([, data]) => {
    const small = deflateSync(data);
    return small.length < data.length ? small : data;
  });
  const directory = 44 + list.length * 20;
  const pad = (data) => Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
  const header = Buffer.alloc(directory);
  header.write('wOFF', 0, 'latin1');
  header.writeUInt32BE(0x00010000, 4);
  header.writeUInt16BE(list.length, 12);
  header.writeUInt32BE(ttf().length, 16);
  let offset = directory;
  list.forEach(([tag, data], i) => {
    const at = 44 + i * 20;
    header.write(tag, at, 'latin1');
    header.writeUInt32BE(offset, at + 4);
    header.writeUInt32BE(packed[i].length, at + 8);
    header.writeUInt32BE(data.length, at + 12);
    header.writeUInt32BE(checksum(data), at + 16);
    offset += pad(packed[i]).length;
  });
  const file = Buffer.concat([header, ...packed.map(pad)]);
  file.writeUInt32BE(file.length, 8);
  return file;
}

/** A real WOFF2 file: the Latin part of Inter, from the package the theme already depends on. */
export function woff2() {
  return readFileSync(
    resolve(
      import.meta.dirname,
      '../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'
    )
  );
}
