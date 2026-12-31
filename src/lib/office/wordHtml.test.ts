import { describe, expect, it } from 'vitest';
import { cleanWordHtml } from './wordHtml';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

function doc(html: string): Document {
  return new DOMParser().parseFromString(cleanWordHtml(html), 'text/html');
}

describe('cleanWordHtml', () => {
  it('keeps headings, lists, tables, text styling and a stored picture', () => {
    const html = `<h1>T</h1><ul><li>a</li></ul><table><tr><td colspan="2">c</td></tr></table><p><strong>b</strong><em>i</em><br><img alt="x" src="${PNG}"></p>`;
    const out = doc(html);
    expect(out.querySelector('h1')).not.toBeNull();
    expect(out.querySelector('td')?.getAttribute('colspan')).toBe('2');
    expect(out.querySelector('img')?.getAttribute('src')).toBe(PNG);
  });

  it('opens http, https and mailto links in a new tab without the opener', () => {
    for (const href of ['http://a.example/', 'https://a.example/', 'mailto:a@example.com']) {
      const link = doc(`<a href="${href}">x</a>`).querySelector('a');
      expect(link?.getAttribute('href')).toBe(href);
      expect(link?.getAttribute('target')).toBe('_blank');
      expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });

  it('removes a javascript: link, and any other kind that is not a web or mail link', () => {
    for (const href of [
      'javascript:alert(1)',
      ' JaVaScRiPt:alert(1)',
      'data:text/html,<b>',
      'vbscript:x',
      'file:///etc/passwd',
      '#bookmark',
      'ftp://x/',
      '//evil.example/',
    ]) {
      const link = doc(`<a href="${href}">x</a>`).querySelector('a');
      expect(link?.hasAttribute('href')).toBe(false);
      expect(link?.hasAttribute('target')).toBe(false);
    }
  });

  it('removes a picture that is not a PNG or JPEG stored in the page', () => {
    for (const src of [
      'http://evil.example/x.png',
      '//evil.example/x.png',
      'data:image/svg+xml;base64,PHN2Zz4=',
      'data:image/gif;base64,R0lGOD',
      'blob:x',
      'x.png',
      '',
    ]) {
      expect(doc(`<p>a<img src="${src}"></p>`).querySelector('img')).toBeNull();
    }
    expect(doc('<img srcset="http://evil.example/x.png 1x">').querySelector('img')).toBeNull();
    expect(doc(`<img src="${PNG.replace('png', 'jpeg')}">`).querySelector('img')).not.toBeNull();
  });

  it('removes script, style, frames, forms, event handlers, classes, ids and styles', () => {
    const out = doc(
      '<p class="fixed inset-0" id="x" style="position:fixed" onclick="x()" onmouseover="x()">t</p><script>x()</script><style>*{}</style><iframe src="http://e/"></iframe><form action="http://e/"><input></form><svg><script>x()</script></svg><object data="x"></object><p data-x="1" name="n">u</p>'
    );
    expect(out.body.innerHTML).toBe('<p>t</p><p>u</p>');
  });
});
