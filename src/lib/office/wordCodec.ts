import mammoth from 'mammoth';
import {
  MAX_DOC_CHARS,
  MAX_DOC_ELEMENTS,
  MAX_DOC_XML_ELEMENTS,
  MAX_DOC_IMAGES,
  MAX_IMAGE_BYTES,
  failureCode,
  type OfficeFailure,
} from './office';
import { cutHtml } from './htmlCut';
import { openPackage, storeZip } from './package';
import { xmlText } from './xml';
import { cutXml } from './xmlCut';

export interface WordResult {
  /** HTML that still has to be cleaned before it is put on the page. */
  readonly html: string;
  readonly chars: number;
  readonly cut: boolean;
  /** True when the cut was made because the document has too many elements (cells, paragraphs). */
  readonly byElements: boolean;
  /** Pictures that were left out: too many, too large, or not PNG or JPEG. */
  readonly skippedImages: number;
}

export type WordReply =
  ({ readonly ok: true } & WordResult) | { readonly ok: false; readonly code: OfficeFailure };

const PICTURES = new Set(['image/png', 'image/jpeg']);

/** The parts mammoth reads: the content types, the relationships and everything of the document itself. */
const isWordPart = (name: string): boolean =>
  name === '[Content_Types].xml' || name === '_rels/.rels' || name.startsWith('word/');

/**
 * Counts the pictures, and drops the ones over the limits (mammoth leaves out a picture whose
 * conversion fails). Only PNG and JPEG are kept, and only as data in the page: nothing is linked.
 */
function pictureConverter(counter: { skipped: number }) {
  let count = 0;
  let bytes = 0;
  const skip = (): never => {
    counter.skipped++;
    throw new Error('picture left out');
  };
  return mammoth.images.imgElement(async (image) => {
    if (!PICTURES.has(image.contentType) || ++count > MAX_DOC_IMAGES) return skip();
    const data = await image.readAsBase64String();
    bytes += data.length;
    if (bytes > MAX_IMAGE_BYTES) return skip();
    return { src: `data:${image.contentType};base64,${data}` };
  });
}

const MAIN_PART = 'word/document.xml';
/** Bytes below which the text of the document is not looked at for its number of elements. */
const SMALL_PART = 1024 * 1024;

/** Cuts the document itself when it has more elements than are read, and says whether it did. */
function limitDocument(parts: Map<string, Uint8Array>): boolean {
  const data = parts.get(MAIN_PART);
  // UTF-16 stays as it is: a new UTF-8 text would contradict its declaration
  if (!data || data.length < SMALL_PART || data[0] === 0xff || data[0] === 0xfe) return false;
  const { xml, cut } = cutXml(xmlText(data), MAX_DOC_XML_ELEMENTS);
  if (cut) parts.set(MAIN_PART, new TextEncoder().encode(xml));
  return cut;
}

/**
 * Turns a `.docx` into simple HTML. The file is unpacked and checked first, and mammoth is given a
 * new ZIP of only what was checked; embedded style maps are ignored, linked files cannot be opened,
 * and the document is cut to about 300,000 characters and 20,000 elements.
 */
export async function convertWord(bytes: Uint8Array): Promise<WordReply> {
  try {
    const parts = await openPackage(bytes, 'word', isWordPart);
    const cutEarly = limitDocument(parts);
    const zip = storeZip(parts);
    const counter = { skipped: 0 };
    const result = await mammoth.convertToHtml(
      { arrayBuffer: zip.buffer as ArrayBuffer },
      {
        convertImage: pictureConverter(counter),
        includeEmbeddedStyleMap: false,
        externalFileAccess: false,
      }
    );
    const shown = cutHtml(result.value, MAX_DOC_CHARS, MAX_DOC_ELEMENTS);
    return {
      ok: true,
      html: shown.html,
      cut: shown.cut || cutEarly,
      chars: shown.chars,
      byElements: shown.byElements || (cutEarly && !shown.cut),
      skippedImages: counter.skipped,
    };
  } catch (error) {
    return { ok: false, code: failureCode(error) };
  }
}
