import { describe, expect, it } from 'vitest';
import { cutHtml } from './htmlCut';

describe('cutHtml', () => {
  it('keeps a short document whole', () => {
    const html =
      '<h1>Title</h1><p>Some <strong>text</strong><br />and an <img src="data:image/png;base64,AAAA" /></p>';
    expect(cutHtml(html, 100)).toEqual({ html, cut: false, chars: 'TitleSome textand an '.length });
  });

  it('cuts inside a paragraph and closes what is open', () => {
    const out = cutHtml('<p>one</p><ul><li>two <em>three four</em></li></ul><p>five</p>', 10);
    expect(out.html).toBe('<p>one</p><ul><li>two <em>thr</em></li></ul>');
    expect(out.cut).toBe(true);
    expect(out.chars).toBe('onetwo three fourfive'.length);
  });

  it('never cuts a tag or a character reference', () => {
    const out = cutHtml('<p>ab&amp;cd</p>', 3);
    expect(out.html).toBe('<p>ab&amp;</p>');
    const whole = cutHtml('<p>ab&amp;cd</p>', 2);
    expect(whole.html).toBe('<p>ab</p>');
    const tag = cutHtml('<p>abc<a href="x">de</a></p>', 3);
    expect(tag.html).toBe('<p>abc<a href="x"></a></p>');
  });

  it('never splits a surrogate pair', () => {
    const out = cutHtml('<p>a😀b</p>', 2);
    expect(out.html).toBe('<p>a</p>');
  });

  it('does not count attributes, so pictures use none of the allowance', () => {
    const picture = `<img src="data:image/png;base64,${'A'.repeat(10_000)}" />`;
    const out = cutHtml(`<p>${picture}abcdef</p>`, 3);
    expect(out.html).toBe(`<p>${picture}abc</p>`);
  });

  it('keeps a comment and an unmatched closing tag from breaking the count', () => {
    const out = cutHtml('<p>a<!-- c --></b>bc</p>', 2);
    expect(out.html).toBe('<p>a<!-- c --></b>b</p>');
  });

  it('counts a lone < or & as text', () => {
    expect(cutHtml('a < b & c', 100).chars).toBe(9);
  });

  it('is fast and bounded for a two million character document', () => {
    const html = '<p>' + 'word '.repeat(400_000) + '</p>';
    const out = cutHtml(html, 300_000);
    expect(out.cut).toBe(true);
    expect(out.chars).toBe(2_000_000);
    expect(out.html.length).toBeLessThan(300_100);
    expect(out.html.endsWith('</p>')).toBe(true);
  });
});
