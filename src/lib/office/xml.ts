import { OfficeError } from './office';

/** One piece of an XML text: an opening tag, a closing tag, or text. */
export type XmlToken =
  | {
      readonly type: 'open';
      readonly name: string;
      readonly attrs: ReadonlyMap<string, string>;
      readonly empty: boolean;
    }
  | { readonly type: 'close'; readonly name: string }
  | { readonly type: 'text'; readonly text: string };

const PREDEFINED = new Map([
  ['lt', '<'],
  ['gt', '>'],
  ['amp', '&'],
  ['quot', '"'],
  ['apos', "'"],
]);

function codePoint(code: number): string {
  return Number.isInteger(code) &&
    code > 0 &&
    code <= 0x10ffff &&
    !(code >= 0xd800 && code <= 0xdfff)
    ? String.fromCodePoint(code)
    : '';
}

/**
 * The text with its character references read. Only the five predefined entities and numeric
 * references are known: any other `&name;` stays as written, because no entity is ever defined or
 * fetched.
 */
export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replaceAll(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (whole, body: string) => {
    if (body.startsWith('#x')) return codePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith('#')) return codePoint(Number.parseInt(body.slice(1), 10));
    return PREDEFINED.get(body) ?? whole;
  });
}

/** Excel writes a character that XML cannot hold as `_x000D_`. */
export function decodeEscapes(text: string): string {
  return text.includes('_x')
    ? text.replaceAll(/_x([0-9a-fA-F]{4})_/g, (_whole, hex: string) =>
        hex.toLowerCase() === '005f' ? '_' : String.fromCharCode(Number.parseInt(hex, 16))
      )
    : text;
}

const TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|(<!DOCTYPE)|<(\/?)([^\s/>]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/giy;
const ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The name without its namespace prefix. */
export const localName = (name: string): string => name.slice(name.indexOf(':') + 1);

function attributesOf(source: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const match of source.matchAll(ATTRIBUTE)) {
    attrs.set(localName(match[1]), decodeEntities(match[2] ?? match[3] ?? ''));
  }
  return attrs;
}

/**
 * True when the bytes declare a document type, which is how external entities are brought in. The
 * bytes are read as Latin-1 and a NUL may sit between letters, so UTF-8 and UTF-16 (with or without
 * a byte order mark) are all found.
 */
export function hasDoctype(bytes: Uint8Array): boolean {
  return /<\0?!\0?d\0?o\0?c\0?t\0?y\0?p\0?e/i.test(new TextDecoder('latin1').decode(bytes));
}

/** The token that one match of `TOKEN` stands for, or null for a comment or an instruction. */
function tokenOf(match: RegExpExecArray): XmlToken | null {
  if (match[2]) throw new OfficeError('doctype');
  if (match[4] === undefined) {
    const text = match[7] === undefined ? match[1] : decodeEntities(match[7]);
    return text === undefined ? null : { type: 'text', text };
  }
  const name = localName(match[4]);
  if (match[3] === '/') return { type: 'close', name };
  return { type: 'open', name, attrs: attributesOf(match[5]), empty: match[6] === '/' };
}

/**
 * Reads XML as a series of tokens. It builds no tree and knows nothing about entities, DTDs or
 * namespaces: a document type declaration is refused, and names are given without their prefix.
 * A text that cannot be read raises `damaged`.
 */
export function* tokens(xml: string, from = 0): Generator<XmlToken> {
  TOKEN.lastIndex = from;
  while (TOKEN.lastIndex < xml.length) {
    const match = TOKEN.exec(xml);
    if (!match) throw new OfficeError('damaged', 'XML cannot be read');
    const token = tokenOf(match);
    if (token) yield token;
    // an element that closes itself is an opening tag and a closing tag
    if (token?.type === 'open' && token.empty) yield { type: 'close', name: token.name };
  }
}

/** The text of a byte array of XML: UTF-8, or UTF-16 when it starts with a byte order mark. */
export function xmlText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}
