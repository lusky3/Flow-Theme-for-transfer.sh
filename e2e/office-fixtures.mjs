// Word and Excel files for the end-to-end tests, written here so that no binary files are kept in the
// repository. Each is a real ZIP (deflate) with the parts that Word and Excel write, in the smallest form.
import { deflateRawSync } from 'node:zlib';

const encoder = new TextEncoder();

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** A ZIP of the given files, each packed with deflate. */
export function zipOf(files) {
  const body = [];
  const directory = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? Buffer.from(content) : content;
    const packed = deflateRawSync(data);
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.set(nameBytes, 30);
    const entry = Buffer.alloc(46 + nameBytes.length);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    entry.set(nameBytes, 46);
    body.push(local, packed);
    directory.push(entry);
    offset += local.length + packed.length;
  }
  const size = directory.reduce((sum, entry) => sum + entry.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, ...directory, end]);
}

export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

export const paragraph = (text, style = '') =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

const link = (id, text) =>
  `<w:p><w:hyperlink r:id="${id}"><w:r><w:t>${text}</w:t></w:r></w:hyperlink></w:p>`;

const picture = (id, kind = 'embed') =>
  `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><wp:docPr id="1" name="p" descr="a red pixel"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:${kind}="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

/** A `.docx` with the given body (WordprocessingML), the extra relationships and the extra files. */
export function docx(body, { relationships = '', files = {}, prolog = '' } = {}) {
  return zipOf({
    '[Content_Types].xml': `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0"?><Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?>${prolog}<w:document xmlns:w="${W}" xmlns:r="${REL}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}</w:body></w:document>`,
    'word/_rels/document.xml.rels': `<?xml version="1.0"?><Relationships xmlns="${PKG_REL}">${relationships}</Relationships>`,
    ...files,
  });
}

const STYLES = `<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`;
const NUMBERING = `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
const item = (text) =>
  `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
const cell = (text) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;

/** Heading, list, table, picture and two links (one of them `javascript:`). */
export function sampleDocx() {
  const body =
    paragraph('Quarterly report', 'Heading1') +
    paragraph('The numbers are in the table below.') +
    item('first point') +
    item('second point') +
    `<w:tbl><w:tr>${cell('Region')}${cell('Total')}</w:tr><w:tr>${cell('North')}${cell('42')}</w:tr></w:tbl>` +
    picture('rIdPng') +
    link('rIdWeb', 'the web site') +
    link('rIdJs', 'a bad link');
  return docx(body, {
    relationships:
      `<Relationship Id="rIdS" Type="${REL}/styles" Target="styles.xml"/>` +
      `<Relationship Id="rIdN" Type="${REL}/numbering" Target="numbering.xml"/>` +
      `<Relationship Id="rIdPng" Type="${REL}/image" Target="media/a.png"/>` +
      `<Relationship Id="rIdWeb" Type="${REL}/hyperlink" Target="https://example.org/page" TargetMode="External"/>` +
      `<Relationship Id="rIdJs" Type="${REL}/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>`,
    files: { 'word/styles.xml': STYLES, 'word/numbering.xml': NUMBERING, 'word/media/a.png': PNG },
  });
}

/** A document that points at a picture on another site, and at one more as a linked file. */
export function linkedImageDocx(address) {
  return docx(picture('rIdLink', 'link') + paragraph('text after the picture'), {
    relationships: `<Relationship Id="rIdLink" Type="${REL}/image" Target="${address}" TargetMode="External"/>`,
  });
}

/** About `chars` characters of text in paragraphs of ordinary words, not repeated, so that it packs as real text does. */
export function bigDocx(chars) {
  let seed = 12345;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const vocabulary = Array.from({ length: 4000 }, () => {
    let text = '';
    for (let n = 2 + (next() % 8); n > 0; n--) text += letters[next() % letters.length];
    return text;
  });
  const word = () => vocabulary[next() % vocabulary.length];
  const paragraphs = [];
  for (let total = 0; total < chars;) {
    let text = '';
    while (text.length < 400) text += `${word()} `;
    total += text.length;
    paragraphs.push(paragraph(text));
  }
  return docx(paragraphs.join(''));
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/** An `.xlsx`: `sheets` is a list of `{ name, xml }` where xml holds the `<sheetData>`. */
export function xlsx(sheets, { strings = [], styles = '', date1904 = false } = {}) {
  const files = {
    '[Content_Types].xml':
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': `<?xml version="1.0"?><workbook xmlns="${MAIN}" xmlns:r="${REL}"><workbookPr${date1904 ? ' date1904="1"' : ''}/><sheets>${sheets
      .map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0"?><Relationships xmlns="${PKG_REL}">${sheets
      .map(
        (_s, i) =>
          `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join(
        ''
      )}<Relationship Id="rIdS" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<?xml version="1.0"?><sst xmlns="${MAIN}">${strings.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`,
  };
  if (styles) files['xl/styles.xml'] = styles;
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] =
      `<?xml version="1.0"?><worksheet xmlns="${MAIN}">${s.xml}</worksheet>`;
  });
  return zipOf(files);
}

const STYLES_XML = `<?xml version="1.0"?><styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="165" formatCode="[h]:mm"/><numFmt numFmtId="166" formatCode="0.0%"/></numFmts><cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="46"/></cellXfs></styleSheet>`;

/** Two sheets: sales with strings, numbers, a date and a boolean, and notes. */
export function sampleXlsx() {
  const sales =
    '<sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>1234.5</v></c><c r="C2" s="1"><v>45292</v></c><c r="D2" t="b"><v>1</v></c></row>' +
    '<row r="3"><c r="A3" t="s"><v>5</v></c><c r="B3"><f>B2*2</f><v>2469</v></c><c r="C3" s="1"><v>45293</v></c><c r="D3" t="b"><v>0</v></c></row>' +
    // 30 hours as [h]:mm and as format 46, and 15.5 per cent
    '<row r="4"><c r="A4" t="s"><v>6</v></c><c r="B4" s="2"><v>1.25</v></c><c r="C4" s="4"><v>1.25</v></c><c r="D4" s="3"><v>0.155</v></c></row>' +
    '</sheetData>';
  const notes =
    '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Only on the second tab</t></is></c></row></sheetData>';
  return xlsx(
    [
      { name: 'Sales', xml: sales },
      { name: 'Notes', xml: notes },
    ],
    { strings: ['Region', 'Total', 'Date', 'Paid', 'North', 'South', 'Shift'], styles: STYLES_XML }
  );
}

/**
 * A sheet of `rows` by `columns` numbers. Written compactly by default (no cell references) so that
 * it stays under 50 MB unpacked; with `refs` every cell has its reference and a type, as openpyxl writes
 * them, which makes 100,000 rows by 20 columns unpack to more than 50 MB. With `dimension` the sheet
 * states its size.
 */
export function bigXlsx(rows, columns, { refs = false, dimension = false } = {}) {
  const name = (c) => String.fromCharCode(65 + c);
  const parts = [
    dimension ? `<dimension ref="A1:${name(columns - 1)}${rows}"/>` : '',
    '<sheetData>',
  ];
  for (let r = 1; r <= rows; r++) {
    let row = `<row r="${r}">`;
    for (let c = 0; c < columns; c++) {
      const value = (r * (c + 3)) % 997;
      row += refs ? `<c r="${name(c)}${r}" t="n"><v>${value}</v></c>` : `<c><v>${value}</v></c>`;
    }
    parts.push(row + '</row>');
  }
  parts.push('</sheetData>');
  return xlsx([{ name: 'Big', xml: parts.join('') }]);
}

/** A small file with a table of `rows` by `columns` empty cells, which has no text and a lot of elements. */
export function emptyCellsDocx(rows, columns) {
  const row = `<w:tr>${'<w:tc><w:p/></w:tc>'.repeat(columns)}</w:tr>`;
  return docx(`<w:tbl>${row.repeat(rows)}</w:tbl>` + paragraph('after the table'));
}

/** The start of an old or password protected Office file. */
export const COMPOUND = Buffer.concat([
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  Buffer.alloc(504),
]);

/** A file that unpacks to 60 MB from a few kilobytes. */
export const bombDocx = () =>
  docx(paragraph('bomb'), { files: { 'word/media/big.bin': Buffer.alloc(60 * 1024 * 1024) } });

export const doctypeDocx = () =>
  docx(paragraph('x'), { prolog: '<!DOCTYPE x [<!ENTITY a SYSTEM "http://127.0.0.1:1/">]>' });
