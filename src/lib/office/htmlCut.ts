export interface Cut {
  readonly html: string;
  /** True when some of the text is not in `html`. */
  readonly cut: boolean;
  /** Characters of text in the whole document. */
  readonly chars: number;
}

const VOID = new Set(['br', 'hr', 'img', 'wbr', 'col']);
const PIECE =
  /<(\/?)([a-zA-Z][a-zA-Z0-9]*)[^>]*?(\/?)>|<!--[\s\S]*?-->|&(?:#x?[0-9a-fA-F]+|[a-zA-Z]+);|[^<&]+|[<&]/g;

/** Characters a piece of HTML shows: none for a tag or a comment, one for a character reference. */
function textSize(piece: string, isTag: boolean): number {
  if (isTag || piece.startsWith('<!--')) return 0;
  return piece.length > 1 && piece.startsWith('&') ? 1 : piece.length;
}

/** Characters of text in some HTML. */
function countText(html: string): number {
  let chars = 0;
  for (const piece of html.matchAll(PIECE)) chars += textSize(piece[0], piece[2] !== undefined);
  return chars;
}

/** How many characters of `text` to keep so that no surrogate pair is split. */
function safeLength(text: string, keep: number): number {
  const last = text.charCodeAt(keep - 1);
  return last >= 0xd800 && last <= 0xdbff ? keep - 1 : keep;
}

/** The closing tags for the elements that are still open, innermost first. */
function closers(open: readonly string[]): string {
  let tags = '';
  for (let i = open.length - 1; i >= 0; i--) tags += `</${open[i]}>`;
  return tags;
}

/** Keeps track of the elements that are open after a tag. */
function track(open: string[], tag: RegExpMatchArray): void {
  const name = (tag[2] ?? '').toLowerCase();
  if (tag[1] === '/') {
    const at = open.lastIndexOf(name);
    if (at !== -1) open.length = at;
  } else if (tag[3] !== '/' && !VOID.has(name)) open.push(name);
}

/**
 * Keeps about the first `maxChars` characters of the text of some HTML and closes every element
 * that is still open, so that the result is whole HTML. It cuts inside a paragraph if need be, never
 * inside a tag or a character reference. Attributes are not counted, so a picture stored in an
 * `img` does not use any of the allowance.
 */
export function cutHtml(html: string, maxChars: number): Cut {
  const open: string[] = [];
  let chars = 0;
  for (const piece of html.matchAll(PIECE)) {
    const isTag = piece[2] !== undefined;
    if (isTag) track(open, piece);
    const size = textSize(piece[0], isTag);
    if (chars + size <= maxChars) {
      chars += size;
      continue;
    }
    // a character reference is kept whole or not at all; plain text is cut at the limit
    const keep = size === 1 ? 0 : safeLength(piece[0], maxChars - chars);
    const rest = countText(html.slice(piece.index + piece[0].length));
    return {
      html: html.slice(0, piece.index) + piece[0].slice(0, keep) + closers(open),
      cut: true,
      chars: chars + size + rest,
    };
  }
  return { html, cut: false, chars };
}
