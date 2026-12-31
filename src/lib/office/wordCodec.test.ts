import { afterEach, describe, expect, it, vi } from 'vitest';
import mammoth from 'mammoth';
import { PNG, docx, imageRelation, paragraph, picture, zipOf } from '../../test/officeFiles';
import { cleanWordHtml } from './wordHtml';
import { convertWord, type WordResult } from './wordCodec';

afterEach(() => {
  vi.restoreAllMocks();
});

const STYLES = `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`;
const NUMBERING = `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

async function convert(file: Uint8Array): Promise<WordResult> {
  const reply = await convertWord(file);
  if (!reply.ok) throw new Error(`failed: ${reply.code}`);
  return reply;
}

describe('convertWord', () => {
  it('turns headings, lists, tables and a picture into HTML', async () => {
    const body =
      paragraph('Title', 'Heading1') +
      '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>first item</w:t></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>cell one</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>cell two</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
      picture('rIdI');
    const file = docx(body, {
      relationships:
        `<Relationship Id="rIdS" Type="${REL}/styles" Target="styles.xml"/>` +
        `<Relationship Id="rIdN" Type="${REL}/numbering" Target="numbering.xml"/>` +
        imageRelation('rIdI', 'media/a.png'),
      files: {
        'word/styles.xml': STYLES,
        'word/numbering.xml': NUMBERING,
        'word/media/a.png': PNG,
      },
    });
    const result = await convert(file);
    expect(result.html).toContain('<h1>Title</h1>');
    expect(result.html).toContain('<ul><li>first item</li></ul>');
    expect(result.html).toContain(
      '<table><tr><td><p>cell one</p></td><td><p>cell two</p></td></tr></table>'
    );
    expect(result.html).toMatch(/<img alt="a picture" src="data:image\/png;base64,iVBOR/);
    expect(result.cut).toBe(false);
    const clean = cleanWordHtml(result.html);
    expect(clean).toContain('<img');
    expect(clean).toContain('<h1>');
  });

  it('shows no linked picture and asks nothing of any server', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const file = docx(picture('rIdL', 'link') + paragraph('after'), {
      relationships: imageRelation('rIdL', 'http://evil.example/x.png', true),
    });
    const result = await convert(file);
    expect(result.html).not.toContain('<img');
    expect(result.html).not.toContain('evil.example');
    expect(result.html).toContain('after');
    expect(fetched).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('leaves out a picture that is not PNG or JPEG, or has no file', async () => {
    const file = docx(picture('rIdA') + picture('rIdB') + paragraph('x'), {
      relationships:
        imageRelation('rIdA', 'media/a.gif') + imageRelation('rIdB', 'media/missing.png'),
      files: { 'word/media/a.gif': 'GIF89a' },
    });
    const result = await convert(file);
    expect(result.html).not.toContain('<img');
  });

  it('shows at most 50 pictures and counts the others', async () => {
    const pictures = Array.from({ length: 55 }, () => picture('rIdI')).join('');
    const file = docx(pictures, {
      relationships: imageRelation('rIdI', 'media/a.png'),
      files: { 'word/media/a.png': PNG },
    });
    const result = await convert(file);
    expect(result.html.match(/<img/g)).toHaveLength(50);
    expect(result.skippedImages).toBe(5);
  });

  it('stops showing pictures when together they are too large', async () => {
    const big = new Uint8Array(PNG.length + 3_000_000);
    big.set(PNG);
    const file = docx(picture('rIdI') + picture('rIdI') + picture('rIdI'), {
      relationships: imageRelation('rIdI', 'media/a.png'),
      files: { 'word/media/a.png': big },
    });
    const result = await convert(file);
    expect(result.html.match(/<img/g)).toHaveLength(1);
    expect(result.skippedImages).toBe(2);
  });

  it('cuts a long document at about 300,000 characters, in whole HTML', async () => {
    const text = 'lorem ipsum '.repeat(2000);
    const file = docx(Array.from({ length: 50 }, () => paragraph(text)).join(''));
    const result = await convert(file);
    expect(result.cut).toBe(true);
    expect(result.chars).toBe(1_200_000);
    expect(cleanWordHtml(result.html)).toBe(result.html.replaceAll('<br />', '<br>'));
    expect(result.html.length).toBeLessThan(300_100);
    expect(result.html.endsWith('</p>')).toBe(true);
  });

  it(
    'cuts a small file with a table of 500,000 empty cells, and says so',
    { timeout: 30_000 },
    async () => {
      const cell = '<w:tc><w:p/></w:tc>';
      const row = `<w:tr>${cell.repeat(100)}</w:tr>`;
      const file = docx(`<w:tbl>${row.repeat(5000)}</w:tbl>` + paragraph('last'));
      expect(file.length).toBeLessThan(200_000);
      const started = performance.now();
      const result = await convert(file);
      expect(result.cut).toBe(true);
      expect(result.byElements).toBe(true);
      expect(result.html.match(/<(?!\/)/g)?.length).toBeLessThanOrEqual(20_000);
      expect(cleanWordHtml(result.html).match(/<(?!\/)/g)?.length).toBeLessThan(20_100);
      expect(performance.now() - started).toBeLessThan(10_000);
    }
  );

  it('refuses a document type declaration before mammoth sees the file', async () => {
    const convertToHtml = vi.spyOn(mammoth, 'convertToHtml');
    const prolog = '<!DOCTYPE x [<!ENTITY a "b">]>';
    expect(await convertWord(docx(paragraph('x'), { prolog }))).toEqual({
      ok: false,
      code: 'doctype',
    });
    expect(convertToHtml).not.toHaveBeenCalled();
  });

  it('stops a compression bomb before mammoth sees the file', async () => {
    const convertToHtml = vi.spyOn(mammoth, 'convertToHtml');
    const bomb = docx(paragraph('x'), {
      files: { 'word/media/big.bin': new Uint8Array(60 * 1024 * 1024) },
    });
    expect(await convertWord(bomb)).toEqual({ ok: false, code: 'too-large' });
    expect(convertToHtml).not.toHaveBeenCalled();
  });

  it('is given only the files that were checked, in a ZIP written for it', async () => {
    const convertToHtml = vi.spyOn(mammoth, 'convertToHtml');
    await convert(docx(paragraph('x'), { files: { 'docProps/core.xml': '<a/>' } }));
    const input = convertToHtml.mock.calls[0][0] as { arrayBuffer: ArrayBuffer };
    const text = new TextDecoder('latin1').decode(input.arrayBuffer);
    expect(text).toContain('word/document.xml');
    expect(text).not.toContain('docProps');
  });

  it('says what is wrong with a file that is not a Word document', async () => {
    expect(await convertWord(new TextEncoder().encode('plain text'))).toEqual({
      ok: false,
      code: 'damaged',
    });
    expect(await convertWord(zipOf({ 'x/y.xml': '<a/>' }))).toEqual({
      ok: false,
      code: 'wrong-type',
    });
    const broken = docx('<w:p><w:r><w:t>unclosed');
    expect(await convertWord(broken)).toMatchObject({ ok: false });
  });

  it('answers damaged for an error of any other kind', async () => {
    vi.spyOn(mammoth, 'convertToHtml').mockRejectedValue(new Error('boom'));
    expect(await convertWord(docx(paragraph('x')))).toEqual({ ok: false, code: 'damaged' });
  });
});
