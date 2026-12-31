import { deflateRawSync } from 'node:zlib';

type Content = string | Uint8Array;

export interface ZipOptions {
  /** Pack with deflate (the default) or store. */
  readonly store?: boolean;
}

const encoder = new TextEncoder();
const bytesOf = (content: Content): Uint8Array =>
  typeof content === 'string' ? encoder.encode(content) : content;

/** The local header of a file and the record of the central directory for it (`offset` is where the header is). */
function headers(
  name: string,
  data: Uint8Array,
  packed: Uint8Array,
  method: number,
  offset: number
) {
  const nameBytes = encoder.encode(name);
  const local = new Uint8Array(30 + nameBytes.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(8, method, true);
  lv.setUint32(18, packed.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  const entry = new Uint8Array(46 + nameBytes.length);
  const ev = new DataView(entry.buffer);
  ev.setUint32(0, 0x02014b50, true);
  ev.setUint16(4, 20, true);
  ev.setUint16(6, 20, true);
  ev.setUint16(10, method, true);
  ev.setUint32(20, packed.length, true);
  ev.setUint32(24, data.length, true);
  ev.setUint16(28, nameBytes.length, true);
  ev.setUint32(42, offset, true);
  entry.set(nameBytes, 46);
  return { local, entry };
}

function join(chunks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** A ZIP of the given files. The sizes in its headers are the true ones. */
export function zipOf(
  files: Readonly<Record<string, Content>>,
  options: ZipOptions = {}
): Uint8Array {
  const body: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = bytesOf(content);
    const packed = options.store ? data : new Uint8Array(deflateRawSync(data));
    const { local, entry } = headers(name, data, packed, options.store ? 0 : 8, offset);
    body.push(local, packed);
    directory.push(entry);
    offset += local.length + packed.length;
  }
  const end = new Uint8Array(22);
  const dv = new DataView(end.buffer);
  dv.setUint32(0, 0x06054b50, true);
  dv.setUint16(8, directory.length, true);
  dv.setUint16(10, directory.length, true);
  dv.setUint32(
    12,
    directory.reduce((sum, entry) => sum + entry.length, 0),
    true
  );
  dv.setUint32(16, offset, true);
  return join([...body, ...directory, end]);
}

/** A 1 by 1 PNG, and a minimal JPEG start, for pictures in a document. */
export const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  ),
  (c) => c.codePointAt(0) ?? 0
);

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Default Extension="jpeg" ContentType="image/jpeg"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

export const paragraph = (text: string, style = ''): string =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

export interface DocxOptions {
  /** More files of the package, by name. */
  readonly files?: Readonly<Record<string, Content>>;
  /** More relationships of the document, as XML. */
  readonly relationships?: string;
  /** Text put before the root element of the document. */
  readonly prolog?: string;
}

/** A `.docx` whose body is the given WordprocessingML. */
export function docx(body: string, options: DocxOptions = {}): Uint8Array {
  return zipOf({
    '[Content_Types].xml': CONTENT_TYPES,
    '_rels/.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?>${options.prolog ?? ''}<w:document ${W} ${R} xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}</w:body></w:document>`,
    'word/_rels/document.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${options.relationships ?? ''}</Relationships>`,
    ...options.files,
  });
}

/** A paragraph with a picture; `kind` is `embed` for a picture inside the file and `link` for a linked one. */
export function picture(id: string, kind: 'embed' | 'link' = 'embed'): string {
  return `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><wp:docPr id="1" name="p" descr="a picture"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:${kind}="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

export const imageRelation = (id: string, target: string, external = false): string =>
  `<Relationship Id="${id}" Type="${REL}/image" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`;

export interface SheetSpec {
  readonly name: string;
  /** The `<sheetData>` and anything after it, as XML. */
  readonly xml: string;
  /** The `state` of the sheet in the workbook: `hidden` or `veryHidden`. */
  readonly state?: string;
}

export interface XlsxOptions {
  readonly strings?: readonly string[];
  readonly styles?: string;
  readonly date1904?: boolean;
  readonly files?: Readonly<Record<string, Content>>;
}

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';

/** An `.xlsx` of the given sheets. */
export function xlsx(sheets: readonly SheetSpec[], options: XlsxOptions = {}): Uint8Array {
  const files: Record<string, Content> = {
    '[Content_Types].xml':
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': `<?xml version="1.0"?><workbook ${MAIN} ${R}><workbookPr${options.date1904 ? ' date1904="1"' : ''}/><sheets>${sheets
      .map(
        (sheet, i) =>
          `<sheet name="${sheet.name}"${sheet.state ? ` state="${sheet.state}"` : ''} sheetId="${i + 1}" r:id="rId${i + 1}"/>`
      )
      .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map(
        (_sheet, i) =>
          `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join(
        ''
      )}<Relationship Id="rIdS" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<?xml version="1.0"?><sst ${MAIN}>${(options.strings ?? []).map((text) => `<si><t>${text}</t></si>`).join('')}</sst>`,
  };
  if (options.styles) files['xl/styles.xml'] = options.styles;
  sheets.forEach((sheet, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] =
      `<?xml version="1.0"?><worksheet ${MAIN}>${sheet.xml}</worksheet>`;
  });
  return zipOf({ ...files, ...options.files });
}

/** A styles part with a date format (index 1), a time format (2), a custom one (3) and a plain number (4). */
export const STYLES = `<?xml version="1.0"?><styleSheet ${MAIN}><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy\\ hh:mm"/></numFmts><cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="21"/><xf numFmtId="164"/><xf numFmtId="2"/></cellXfs></styleSheet>`;

/** A styles part with elapsed time (1: `[h]:mm`, 2: built-in 46) and percentages (3: `0.0%`, 4: built-in 9, 5: built-in 10). */
export const ELAPSED_AND_PERCENT = `<?xml version="1.0"?><styleSheet ${MAIN}><numFmts count="2"><numFmt numFmtId="165" formatCode="[h]:mm"/><numFmt numFmtId="166" formatCode="0.0%"/></numFmts><cellXfs count="6"><xf numFmtId="0"/><xf numFmtId="165"/><xf numFmtId="46"/><xf numFmtId="166"/><xf numFmtId="9"/><xf numFmtId="10"/></cellXfs></styleSheet>`;
