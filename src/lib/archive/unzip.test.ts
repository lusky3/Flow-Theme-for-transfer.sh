import { describe, expect, it } from 'vitest';
import { zipOf } from '../../test/officeFiles';
import { unzip } from './zip';

async function unpack(zip: Uint8Array, maxTotalBytes = 1_000_000) {
  const seen = new Map<string, string>();
  await unzip(zip, { maxTotalBytes, maxEntries: 100 }, (name, data) => {
    seen.set(name, new TextDecoder().decode(data));
  });
  return seen;
}

/** Sets a field of the first central directory record. */
function patch(zip: Uint8Array, at: number, size: 2 | 4, value: number): Uint8Array {
  const copy = zip.slice();
  const view = new DataView(copy.buffer);
  for (let i = 0; i + 46 < copy.length; i++) {
    if (view.getUint32(i, true) === 0x02014b50) {
      if (size === 2) view.setUint16(i + at, value, true);
      else view.setUint32(i + at, value, true);
      return copy;
    }
  }
  return copy;
}

describe('unzip', () => {
  it('unpacks packed and stored files and skips folders', async () => {
    const files = { 'a.txt': 'hello hello hello', 'dir/': '', 'dir/b.txt': 'world' };
    expect([...(await unpack(zipOf(files)))]).toEqual([
      ['a.txt', 'hello hello hello'],
      ['dir/b.txt', 'world'],
    ]);
    expect([...(await unpack(zipOf(files, { store: true })))]).toEqual([
      ['a.txt', 'hello hello hello'],
      ['dir/b.txt', 'world'],
    ]);
  });

  it('refuses what is not a ZIP', async () => {
    await expect(unpack(new Uint8Array(10))).rejects.toThrow(/not a ZIP/);
  });

  it('refuses a stored file that is over the budget, without reading its size field', async () => {
    await expect(unpack(zipOf({ a: 'x'.repeat(50) }, { store: true }), 10)).rejects.toThrow(
      /more data/
    );
  });

  it('stops a packed file at the budget', async () => {
    await expect(unpack(zipOf({ a: new Uint8Array(5_000_000) }), 1000)).rejects.toThrow(
      /more data/
    );
  });

  it('refuses a packing it does not know, and ZIP64 markers', async () => {
    const zip = zipOf({ a: 'x' });
    await expect(unpack(patch(zip, 10, 2, 12))).rejects.toThrow(/packing/);
    await expect(unpack(patch(zip, 20, 4, 0xffffffff))).rejects.toThrow(/ZIP64/);
    await expect(unpack(patch(zip, 42, 4, 0xffffffff))).rejects.toThrow(/ZIP64/);
  });

  it('refuses a file whose header or data is not where the directory says', async () => {
    const zip = zipOf({ a: 'some text here' });
    await expect(unpack(patch(zip, 42, 4, 5))).rejects.toThrow(/damaged/);
    await expect(unpack(patch(zip, 20, 4, 5000))).rejects.toThrow(/cut short/);
  });

  it('refuses packed data that is not deflate', async () => {
    const zip = zipOf({ a: 'some text here' }, { store: true });
    await expect(unpack(patch(zip, 10, 2, 8))).rejects.toThrow(/damaged/);
  });

  it('reads an empty packed file', async () => {
    const zip = patch(zipOf({ a: '' }, { store: true }), 10, 2, 8);
    expect([...(await unpack(zip))]).toEqual([['a', '']]);
  });
});
