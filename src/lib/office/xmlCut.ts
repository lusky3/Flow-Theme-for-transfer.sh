export interface XmlCut {
  readonly xml: string;
  readonly cut: boolean;
}

/** A tag, with attribute values that may hold `>`. A comment or CDATA section matches too, so that its text is skipped. */
const TAG =
  /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<(\/?)([^\s/>!?]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;

/**
 * Keeps the first `maxElements` elements of some XML and closes the ones that are open, so that a
 * reader is never given more than that. Word's reader takes about as long for an element as for a
 * hundred characters, and a file of a few kilobytes can hold a million elements.
 */
export function cutXml(xml: string, maxElements: number): XmlCut {
  const open: string[] = [];
  let elements = 0;
  for (const tag of xml.matchAll(TAG)) {
    const [, closing, name, , selfClosing] = tag;
    // a comment or a CDATA section
    if (name === undefined) continue;
    if (closing === '/') {
      const at = open.lastIndexOf(name);
      if (at !== -1) open.length = at;
    } else {
      if (++elements > maxElements) {
        const closers = open.reduceRight((tags, entry) => `${tags}</${entry}>`, '');
        return { xml: xml.slice(0, tag.index) + closers, cut: true };
      }
      if (selfClosing !== '/') open.push(name);
    }
  }
  return { xml, cut: false };
}
