// Small PDF files built by hand for the PDF viewer tests: no fixture files, no tools.
import { createHash } from 'node:crypto';

const PAD = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');

/** RC4, which the oldest PDF security handler uses. */
function rc4(key, data) {
  const s = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  let a = 0;
  let b = 0;
  for (let n = 0; n < data.length; n++) {
    a = (a + 1) & 255;
    b = (b + s[a]) & 255;
    [s[a], s[b]] = [s[b], s[a]];
    out[n] = data[n] ^ s[(s[a] + s[b]) & 255];
  }
  return out;
}

const md5 = (...parts) => createHash('md5').update(Buffer.concat(parts)).digest();
const padded = (password) => Buffer.concat([Buffer.from(password, 'latin1'), PAD]).subarray(0, 32);
const hex = (buf) => `<${buf.toString('hex')}>`;

/** The keys of a 40-bit RC4 security handler (revision 2) that asks for `password` to open the file. */
function encryption(password, id) {
  const owner = rc4(md5(padded('owner-secret')).subarray(0, 5), padded(password));
  const flags = Buffer.alloc(4);
  flags.writeInt32LE(-4);
  const key = md5(padded(password), owner, flags, id).subarray(0, 5);
  return { key, owner, user: rc4(key, PAD) };
}

const escapeText = (text) => text.replaceAll(/[\\()]/g, String.raw`\$&`);

/** Content that draws `text` large enough to read at any zoom. */
const pageContent = (text) => `BT /F1 36 Tf 72 700 Td (${escapeText(text)}) Tj ET`;

/**
 * A PDF with one page per entry of `pages` (each page says its text in Helvetica, a standard font
 * the viewer has to load). `password` makes it need that password to open. `link` adds a link
 * box over the top of the first page.
 */
export function makePdf({ pages = ['Page one'], password, link } = {}) {
  const id = Buffer.from('0123456789abcdef');
  const enc = password === undefined ? null : encryption(password, id);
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
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObj} 0 R${annots} >>`
    );
    const raw = Buffer.from(pageContent(text), 'latin1');
    const data = enc
      ? rc4(
          md5(enc.key, Buffer.from([contentObj & 255, contentObj >> 8, 0, 0, 0])).subarray(0, 10),
          raw
        )
      : raw;
    add({ stream: data });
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
  const encrypt = enc
    ? ` /Encrypt << /Filter /Standard /V 1 /R 2 /O ${hex(enc.owner)} /U ${hex(enc.user)} /P -4 >>`
    : '';
  table += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /ID [${hex(id)} ${hex(id)}]${encrypt} >>\nstartxref\n${xref}\n%%EOF\n`;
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
