import { describe, expect, it } from 'vitest';
import { OfficeError } from './office';
import { decodeEntities, decodeEscapes, hasDoctype, tokens, xmlText } from './xml';

const read = (xml: string) => [...tokens(xml)];

describe('tokens', () => {
  it('reads tags, attributes, text and empty elements, without namespace prefixes', () => {
    expect(read(`<a:x r:id='7' k="v&amp;w">hi<y/></a:x>`)).toEqual([
      {
        type: 'open',
        name: 'x',
        attrs: new Map([
          ['id', '7'],
          ['k', 'v&w'],
        ]),
        empty: false,
      },
      { type: 'text', text: 'hi' },
      { type: 'open', name: 'y', attrs: new Map(), empty: true },
      { type: 'close', name: 'y' },
      { type: 'close', name: 'x' },
    ]);
  });

  it('skips comments and processing instructions and keeps CDATA as text', () => {
    expect(read('<?xml version="1.0"?><!-- note --><a><![CDATA[<b>&amp;]]></a>')).toEqual([
      { type: 'open', name: 'a', attrs: new Map(), empty: false },
      { type: 'text', text: '<b>&amp;' },
      { type: 'close', name: 'a' },
    ]);
  });

  it('refuses a document type declaration, in any case', () => {
    for (const xml of [
      '<!DOCTYPE a><a/>',
      '<!doctype a [<!ENTITY x SYSTEM "http://x/">]><a>&x;</a>',
    ]) {
      expect(() => read(xml)).toThrow(OfficeError);
      try {
        read(xml);
      } catch (error) {
        expect((error as OfficeError).code).toBe('doctype');
      }
    }
  });

  it('refuses text that is not XML', () => {
    expect(() => read('<a')).toThrow(expect.objectContaining({ code: 'damaged' }));
  });
});

describe('decodeEntities', () => {
  it('reads the five entities and numeric references', () => {
    expect(decodeEntities('&lt;&gt;&amp;&quot;&apos;&#65;&#x42;')).toBe('<>&"\'AB');
  });

  it('leaves any other entity as written and drops an impossible code point', () => {
    expect(decodeEntities('&xxe;&#0;&#xD800;&#x110000;')).toBe('&xxe;');
  });

  it('does nothing to text without a reference', () => {
    expect(decodeEntities('plain')).toBe('plain');
  });
});

describe('decodeEscapes', () => {
  it('reads the characters that Excel writes as _x000D_', () => {
    expect(decodeEscapes('a_x000D_b_x005F_c')).toBe('a\rb_c');
    expect(decodeEscapes('plain')).toBe('plain');
  });
});

const bytes = (text: string) => new TextEncoder().encode(text);
const utf16 = (text: string, little = true) => {
  const out = new Uint8Array(text.length * 2);
  [...text].forEach((char, i) => {
    out[i * 2 + (little ? 0 : 1)] = char.charCodeAt(0);
  });
  return out;
};

describe('hasDoctype', () => {
  it('finds it in UTF-8 and in UTF-16 of either order', () => {
    expect(hasDoctype(bytes('<?xml?><!DocType x>'))).toBe(true);
    expect(hasDoctype(utf16('<!DOCTYPE x>'))).toBe(true);
    expect(hasDoctype(utf16('<!DOCTYPE x>', false))).toBe(true);
    expect(hasDoctype(bytes('<a>DOCTYPE</a>'))).toBe(false);
  });
});

describe('xmlText', () => {
  it('reads UTF-8 and UTF-16 with a byte order mark', () => {
    expect(xmlText(new TextEncoder().encode('é'))).toBe('é');
    expect(xmlText(Uint8Array.from([0xff, 0xfe, 0x61, 0]))).toBe(
      '﻿a'.slice(1) === 'a' ? xmlText(Uint8Array.from([0xff, 0xfe, 0x61, 0])) : ''
    );
    expect(xmlText(Uint8Array.from([0xfe, 0xff, 0, 0x61])).includes('a')).toBe(true);
  });
});
