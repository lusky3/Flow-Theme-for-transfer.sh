// Small PDF files built by hand for the PDF viewer tests: no fixture files, no tools.
// A PDF that needs the password "open-sesame" to open (made once with the 40-bit RC4 security
// handler of PDF 1.4, the oldest one), kept as bytes so no cipher code is needed here.
const LOCKED_PDF = Buffer.from(
  'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFs0IDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iago0IDAgb2JqCjw8IC9UeXBlIC9QYWdlIC9QYXJlbnQgMiAwIFIgL01lZGlhQm94IFswIDAgNjEyIDc5Ml0gL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgMyAwIFIgPj4gPj4gL0NvbnRlbnRzIDUgMCBSID4+CmVuZG9iago1IDAgb2JqCjw8IC9MZW5ndGggMzcgPj4Kc3RyZWFtCnhdjfZQU5+RJG8JvWiUSmUDn2x4lROhKuBpz00rYc+AvZ1fCgMKZW5kc3RyZWFtCmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCjAwMDAwMDAxODUgMDAwMDAgbiAKMDAwMDAwMDMxMSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDYgL1Jvb3QgMSAwIFIgL0lEIFs8MzAzMTMyMzMzNDM1MzYzNzM4Mzk2MTYyNjM2NDY1NjY+IDwzMDMxMzIzMzM0MzUzNjM3MzgzOTYxNjI2MzY0NjU2Nj5dIC9FbmNyeXB0IDw8IC9GaWx0ZXIgL1N0YW5kYXJkIC9WIDEgL1IgMiAvTyA8OTNhNTJkZmFjZmRkMjlmNWM3MGUxNTc1NmIyMGJmYWJiMGE0MjMyZGY4ZmU1Nzg3NmQ5M2IyZGNhOTBlM2Y0ZT4gL1UgPGYxZTVhOTkyOWQwNzA3NDc4NTU2YTA4ZWFjYjg5MTdlYjlhZGQzOGQwZThmMGMzOTU1NDg5ZGNlNTFkMDJiOWY+IC9QIC00ID4+ID4+CnN0YXJ0eHJlZgozOTgKJSVFT0YK',
  'base64'
);

/** A PDF that asks for a password to open. */
export const lockedPdf = () => Buffer.from(LOCKED_PDF);

const escapeText = (text) => text.replaceAll(/[\\()]/g, String.raw`\$&`);

/** Content that draws `text` large enough to read at any zoom. */
const pageContent = (text) => `BT /F1 36 Tf 72 700 Td (${escapeText(text)}) Tj ET`;

/**
 * A PDF with one page per entry of `pages` (each page says its text in Helvetica, a standard font
 * the viewer has to load). `link` adds a link
 * box over the top of the first page.
 */
export function makePdf({ pages = ['Page one'], link, size = [612, 792] } = {}) {
  const objects = [];
  const add = (body) => objects.push(body);
  const count = pages.length;
  const firstPageObj = 4;
  const kids = pages.map((_, i) => `${firstPageObj + i * 2} 0 R`).join(' ');
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Kids [${kids}] /Count ${count} >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((text, i) => {
    const contentObj = firstPageObj + i * 2 + 1;
    const annots =
      i === 0 && link
        ? ` /Annots [<< /Type /Annot /Subtype /Link /Rect [72 690 400 740] /Border [0 0 0] /A << /S /URI /URI (${escapeText(link)}) >> >>]`
        : '';
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size[0]} ${size[1]}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObj} 0 R${annots} >>`
    );
    add({ stream: Buffer.from(pageContent(text), 'latin1') });
  });
  const parts = [Buffer.from('%PDF-1.4\n')];
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(parts.reduce((n, p) => n + p.length, 0));
    if (typeof body === 'string') {
      parts.push(Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`));
    } else {
      parts.push(
        Buffer.from(`${i + 1} 0 obj\n<< /Length ${body.stream.length} >>\nstream\n`),
        body.stream,
        Buffer.from('\nendstream\nendobj\n')
      );
    }
  });
  const xref = parts.reduce((n, p) => n + p.length, 0);
  let table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) table += `${String(offset).padStart(10, '0')} 00000 n \n`;
  table += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  parts.push(Buffer.from(table));
  return Buffer.concat(parts);
}

/** A PDF cut off in the middle of its page data: the header is right and the rest is not. */
export function damagedPdf() {
  const whole = makePdf({ pages: ['Never shown'] });
  return whole.subarray(0, Math.floor(whole.length / 2));
}

/** A valid PDF padded past 25 MiB (bytes after the end marker are ignored). */
export function oversizedPdf() {
  return Buffer.concat([makePdf(), Buffer.alloc(25 * 1024 * 1024 + 1024, 0x20)]);
}

/**
 * A PDF whose page is one image drawn over the whole page, stored with `filter`. Used to prove that
 * the WebAssembly decoders for JPEG 2000 and JBIG2 are shipped and run.
 */
function imagePdf({ filter, data, extra = '', width = 8, height = 8, colorSpace }) {
  const content = Buffer.from('q 200 0 0 200 0 0 cm /Im0 Do Q', 'latin1');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>',
    {
      dict: `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /Filter /${filter} ${extra} ${colorSpace ?? ''} >>`,
      stream: data,
    },
    { dict: '<< >>', stream: content },
  ];
  const parts = [Buffer.from('%PDF-1.5\n')];
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(parts.reduce((n, p) => n + p.length, 0));
    if (typeof body === 'string') {
      parts.push(Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`));
    } else {
      const dict = body.dict.replace(/ >>$/, ` /Length ${body.stream.length} >>`);
      parts.push(
        Buffer.from(`${i + 1} 0 obj\n${dict}\nstream\n`),
        body.stream,
        Buffer.from('\nendstream\nendobj\n')
      );
    }
  });
  const xref = parts.reduce((n, p) => n + p.length, 0);
  let table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) table += `${String(offset).padStart(10, '0')} 00000 n \n`;
  table += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  parts.push(Buffer.from(table));
  return Buffer.concat(parts);
}

const u32 = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const u16 = (n) => Buffer.from([(n >>> 8) & 255, n & 255]);

/**
 * A JPEG 2000 codestream of 8 x 8 pixels, one component, with a single empty packet: no coded data,
 * so every sample decodes to the middle value (mid grey). Decoding it needs the OpenJPEG module.
 */
function jpxCodestream() {
  const siz = Buffer.concat([
    u16(0xff51),
    u16(41),
    u16(0),
    u32(8),
    u32(8),
    u32(0),
    u32(0),
    u32(8),
    u32(8),
    u32(0),
    u32(0),
    u16(1),
    Buffer.from([7, 1, 1]),
  ]);
  const cod = Buffer.concat([
    u16(0xff52),
    u16(12),
    Buffer.from([0, 0]),
    u16(1),
    Buffer.from([0, 0, 4, 4, 0, 1]),
  ]);
  const qcd = Buffer.concat([u16(0xff5c), u16(4), Buffer.from([0x40, 0x40])]);
  const sot = Buffer.concat([u16(0xff90), u16(10), u16(0), u32(15), Buffer.from([0, 1])]);
  return Buffer.concat([
    u16(0xff4f),
    siz,
    cod,
    qcd,
    sot,
    u16(0xff93),
    Buffer.from([0]),
    u16(0xffd9),
  ]);
}

/** An image PDF that only a JPEG 2000 decoder can draw: a grey square. */
export const jpxPdf = () =>
  imagePdf({ filter: 'JPXDecode', data: jpxCodestream(), colorSpace: '/ColorSpace /DeviceGray' });

/**
 * An 8 x 8 all black JBIG2 bitmap: a page information segment and an immediate generic region coded
 * with MMR (the first row in horizontal mode, the other seven as "same as above"). With JBIG2 a 1 bit
 * is black.
 */
function jbig2Stream() {
  const segment = (number, type, data) =>
    Buffer.concat([u32(number), Buffer.from([type, 0, 1]), u32(data.length), data]);
  const page = Buffer.concat([u32(8), u32(8), u32(0), u32(0), Buffer.from([0]), u16(0)]);
  // 001 | 00110101 (white 0) | 000101 (black 8) | 11 x 7 (each row as the one above: two V0 codes) = 31 bits, padded
  const mmr = Buffer.from([0b00100110, 0b10100010, 0b11111111, 0b11111110]);
  const region = Buffer.concat([
    u32(8),
    u32(8),
    u32(0),
    u32(0),
    Buffer.from([0]),
    Buffer.from([1]),
    mmr,
  ]);
  return Buffer.concat([segment(0, 48, page), segment(1, 38, region)]);
}

/** An image PDF that only a JBIG2 decoder can draw: a black square. */
export const jbig2Pdf = () =>
  imagePdf({
    filter: 'JBIG2Decode',
    data: jbig2Stream(),
    extra: '/ColorSpace /DeviceGray /BitsPerComponent 1',
  });
