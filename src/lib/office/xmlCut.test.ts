import { describe, expect, it } from 'vitest';
import { cutXml } from './xmlCut';

describe('cutXml', () => {
  it('keeps XML that is within the limit as it is', () => {
    const xml = '<?xml version="1.0"?><a><b x="1"/><!-- c --><c>t</c></a>';
    expect(cutXml(xml, 10)).toEqual({ xml, cut: false });
  });

  it('keeps the first elements and closes the ones that are open', () => {
    const out = cutXml(
      '<w:body><w:tbl><w:tr><w:tc/><w:tc/><w:tc/></w:tr></w:tbl><w:p/></w:body>',
      4
    );
    expect(out).toEqual({ xml: '<w:body><w:tbl><w:tr><w:tc/></w:tr></w:tbl></w:body>', cut: true });
  });

  it('is not fooled by a ">" inside an attribute, a stray closing tag or a CDATA section', () => {
    const out = cutXml('<a><b t="x>y"><c/></z></b><![CDATA[<d>]]><e/></a>', 3);
    expect(out.cut).toBe(true);
    expect(out.xml).toBe('<a><b t="x>y"><c/></z></b><![CDATA[<d>]]></a>');
  });

  it('is quick for a million elements', () => {
    const xml = `<t>${'<c><p/></c>'.repeat(500_000)}</t>`;
    const started = performance.now();
    const out = cutXml(xml, 200_000);
    expect(out.cut).toBe(true);
    expect(out.xml.length).toBeLessThan(xml.length / 2);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
