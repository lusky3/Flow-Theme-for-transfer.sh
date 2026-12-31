import { describe, expect, it, vi } from 'vitest';
import { unzip } from '../archive/zip';
import { docx, paragraph, zipOf } from '../../test/officeFiles';
import { OfficeError } from './office';
import { openPackage, storeZip } from './package';

const keepAll = () => true;

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof OfficeError ? error.code : 'other';
  }
  return 'none';
}

/** Changes the size a ZIP states for its first file, which is a lie. */
function lieAboutSize(zip: Uint8Array, size: number): Uint8Array {
  const copy = zip.slice();
  const view = new DataView(copy.buffer);
  for (let at = 0; at + 46 < copy.length; at++) {
    if (view.getUint32(at, true) === 0x02014b50) {
      view.setUint32(at + 24, size, true);
      break;
    }
  }
  return copy;
}

describe('openPackage', () => {
  it('returns the parts that were asked for', async () => {
    const parts = await openPackage(docx(paragraph('hi')), 'word', (name) =>
      name.startsWith('word/')
    );
    expect(new Set(parts.keys())).toEqual(
      new Set(['word/_rels/document.xml.rels', 'word/document.xml'])
    );
  });

  it('does not return a part whose name climbs out of the package or starts from the root', async () => {
    const file = docx(paragraph('hi'), { files: { '../evil.xml': '<a/>', '/root.xml': '<a/>' } });
    const parts = await openPackage(file, 'word', keepAll);
    expect([...parts.keys()].some((name) => name.includes('evil') || name.includes('root'))).toBe(
      false
    );
  });

  it('says a password protected file, which is not a ZIP, is protected', async () => {
    const compound = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0]);
    expect(await failure(openPackage(compound, 'word', keepAll))).toBe('password');
  });

  it('says a ZIP with encrypted files is protected', async () => {
    const zip = zipOf({ 'word/document.xml': '<a/>' }).slice();
    const view = new DataView(zip.buffer);
    for (let at = 0; at + 46 < zip.length; at++) {
      if (view.getUint32(at, true) === 0x02014b50) view.setUint16(at + 8, 1, true);
    }
    expect(await failure(openPackage(zip, 'word', keepAll))).toBe('password');
  });

  it('says what is not a ZIP, or cut short, is damaged', async () => {
    expect(await failure(openPackage(new TextEncoder().encode('just text'), 'word', keepAll))).toBe(
      'damaged'
    );
    const cut = docx(paragraph('hi')).slice(0, 120);
    expect(await failure(openPackage(cut, 'word', keepAll))).toBe('damaged');
    expect(await failure(openPackage(new Uint8Array(0), 'sheet', keepAll))).toBe('damaged');
  });

  it('refuses a file with macros, by its project or by its content types', async () => {
    const project = docx(paragraph('hi'), { files: { 'word/vbaProject.bin': 'x' } });
    expect(await failure(openPackage(project, 'word', keepAll))).toBe('macros');
    const types = zipOf({
      '[Content_Types].xml':
        '<Override ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>',
      'word/document.xml': '<w:document/>',
    });
    expect(await failure(openPackage(types, 'word', keepAll))).toBe('macros');
  });

  it('refuses a file that is not of the kind asked for', async () => {
    expect(
      await failure(openPackage(zipOf({ 'ppt/presentation.xml': '<a/>' }), 'word', keepAll))
    ).toBe('wrong-type');
    expect(await failure(openPackage(docx(paragraph('hi')), 'sheet', keepAll))).toBe('wrong-type');
  });

  it('refuses a document type declaration in any XML part, even in UTF-16', async () => {
    const entity = '<!DOCTYPE x [<!ENTITY a SYSTEM "http://evil/">]><x>&a;</x>';
    expect(
      await failure(openPackage(docx(paragraph('hi'), { prolog: entity }), 'word', keepAll))
    ).toBe('doctype');
    const other = docx(paragraph('hi'), { files: { 'word/other.xml': entity } });
    expect(await failure(openPackage(other, 'word', keepAll))).toBe('doctype');
    const utf16 = Uint8Array.from([...entity].flatMap((c) => [c.charCodeAt(0), 0]));
    const wide = docx(paragraph('hi'), { files: { 'word/wide.xml': utf16 } });
    expect(await failure(openPackage(wide, 'word', keepAll))).toBe('doctype');
  });

  it('does not look for a document type declaration in a picture', async () => {
    const file = docx(paragraph('hi'), { files: { 'word/media/a.png': '<!DOCTYPE' } });
    expect(await failure(openPackage(file, 'word', keepAll))).toBe('none');
  });

  it('counts what comes out, not what the file says, so a compression bomb is stopped', async () => {
    const bomb = zipOf({ 'word/document.xml': new Uint8Array(60 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(100_000);
    const lie = lieAboutSize(bomb, 100);
    const started = performance.now();
    expect(await failure(openPackage(lie, 'word', keepAll))).toBe('too-large');
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('counts all files together, not one by one', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => [`word/f${i}.bin`, new Uint8Array(9 * 1024 * 1024)])
    );
    expect(
      await failure(openPackage(zipOf({ 'word/document.xml': '<a/>', ...files }), 'word', keepAll))
    ).toBe('too-large');
  });

  it('refuses a ZIP with too many files', async () => {
    const files = Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`f${i}`, '']));
    expect(await failure(openPackage(zipOf(files, { store: true }), 'word', keepAll))).toBe(
      'too-large'
    );
  });

  it('says a browser without raw deflate cannot show the file', async () => {
    vi.stubGlobal('DecompressionStream', undefined);
    expect(await failure(openPackage(docx(paragraph('hi')), 'word', keepAll))).toBe('unsupported');
    vi.stubGlobal('DecompressionStream', function Broken() {
      throw new TypeError('no');
    });
    expect(await failure(openPackage(docx(paragraph('hi')), 'word', keepAll))).toBe('unsupported');
    vi.unstubAllGlobals();
  });
});

describe('storeZip', () => {
  it('writes a ZIP that the reader reads back, with the names and bytes it was given', async () => {
    const parts = new Map([
      ['a/b.xml', new TextEncoder().encode('<a>é</a>')],
      ['c.bin', Uint8Array.from([0, 1, 2, 255])],
      ['empty', new Uint8Array(0)],
    ]);
    const seen = new Map<string, Uint8Array>();
    await unzip(storeZip(parts), { maxTotalBytes: 1000, maxEntries: 10 }, (name, data) => {
      seen.set(name, data);
    });
    expect([...seen.keys()]).toEqual(['a/b.xml', 'c.bin', 'empty']);
    expect([...(seen.get('c.bin') ?? [])]).toEqual([0, 1, 2, 255]);
    expect(new TextDecoder().decode(seen.get('a/b.xml'))).toBe('<a>é</a>');
  });
});
