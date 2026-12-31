import { describe, expect, it } from 'vitest';
import { ELAPSED_AND_PERCENT, STYLES, xlsx } from '../../test/officeFiles';
import { readSheetFile } from './sheetCodec';
import { columnOf, readSheet, resolveTarget } from './sheet';
import type { Workbook } from './sheet';

async function read(...args: Parameters<typeof xlsx>): Promise<Workbook> {
  const reply = await readSheetFile(xlsx(...args));
  if (!reply.ok) throw new Error(`failed: ${reply.code}`);
  return reply;
}

const NONE = { strings: [], formats: [], is1904: false };

describe('columnOf', () => {
  it('turns letters into a column number from 0', () => {
    expect(columnOf('A1')).toBe(0);
    expect(columnOf('Z9')).toBe(25);
    expect(columnOf('AA10')).toBe(26);
    expect(columnOf('b2')).toBe(1);
    expect(columnOf('')).toBe(-1);
  });
});

describe('resolveTarget', () => {
  it('resolves a target against the folder of the workbook', () => {
    expect(resolveTarget('worksheets/sheet1.xml')).toBe('xl/worksheets/sheet1.xml');
    expect(resolveTarget('/xl/worksheets/s.xml')).toBe('xl/worksheets/s.xml');
    expect(resolveTarget('../other/s.xml')).toBe('other/s.xml');
    expect(resolveTarget('./a.xml')).toBe('xl/a.xml');
  });
});

describe('the cells of a sheet', () => {
  it('reads shared and inline strings, numbers, booleans, errors and stored formula results', async () => {
    const sheetData = `<sheetData><row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="inlineStr"><is><t>inline</t></is></c>
      <c r="C1"><v>0.30000000000000004</v></c>
      <c r="D1" t="b"><v>1</v></c>
      <c r="E1" t="b"><v>0</v></c>
      <c r="F1" t="e"><v>#DIV/0!</v></c>
      <c r="G1" t="str"><f>A1&amp;"x"</f><v>hello x</v></c>
      <c r="H1"><f>1+2</f><v>3</v></c>
      <c r="I1" t="inlineStr"><is><r><t>rich </t></r><r><t>text</t></r></is></c>
      <c r="J1" t="d"><v>2024-05-06T00:00:00</v></c>
    </row></sheetData>`;
    const { sheets } = await read([{ name: 'Data', xml: sheetData }], {
      strings: ['shared &amp; &lt;b&gt;'],
    });
    expect(sheets[0].name).toBe('Data');
    expect(sheets[0].rows[0]).toEqual([
      'shared & <b>',
      'inline',
      '0.3',
      'TRUE',
      'FALSE',
      '#DIV/0!',
      'hello x',
      '3',
      'rich text',
      '2024-05-06T00:00:00',
    ]);
  });

  it('leaves out the phonetic guide of a shared string and decodes _x000D_', async () => {
    const { sheets } = await read(
      [
        {
          name: 'S',
          xml: '<sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row></sheetData>',
        },
      ],
      {
        files: {
          'xl/sharedStrings.xml':
            '<sst><si><t>base</t><rPh sb="0" eb="1"><t>guide</t></rPh></si><si><t>a_x000D_b</t></si></sst>',
        },
      }
    );
    expect(sheets[0].rows[0]).toEqual(['base', 'a\rb']);
  });

  it('reads empty items, items that close themselves and prefixed names of shared strings', async () => {
    const { sheets } = await read(
      [
        {
          name: 'S',
          xml: '<sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c t="s"><v>2</v></c><c t="s"><v>3</v></c></row></sheetData>',
        },
      ],
      {
        files: {
          'xl/sharedStrings.xml':
            '<x:sst><x:si/><x:si ><x:t>a &amp; b</x:t></x:si><x:si><x:r><x:t>r</x:t></x:r><x:r><x:t> 1</x:t></x:r></x:si><x:si /></x:sst>',
        },
      }
    );
    expect(sheets[0].rows[0]).toEqual(['', 'a & b', 'r 1']);
  });

  it('numbers cells and rows that carry no reference one after the other', async () => {
    const xml =
      '<sheetData><row><c><v>1</v></c><c><v>2</v></c></row><row><c><v>3</v></c></row></sheetData>';
    const { sheets } = await read([{ name: 'S', xml }]);
    expect(sheets[0].rows).toEqual([['1', '2'], ['3']]);
  });

  it('keeps empty cells and rows in their place', async () => {
    const xml =
      '<sheetData><row r="2"><c r="C2"><v>x</v></c></row><row r="4"><c r="A4"><v>y</v></c></row></sheetData>';
    const { sheets } = await read([{ name: 'S', xml }]);
    expect(sheets[0].rows).toEqual([[], ['', '', 'x'], [], ['y']]);
  });

  it('tells a string from a number even when it looks like one', async () => {
    const xml =
      '<sheetData><row><c t="s"><v>0</v></c><c><v>007</v></c><c><v>abc</v></c></row></sheetData>';
    const { sheets } = await read([{ name: 'S', xml }], { strings: ['007'] });
    expect(sheets[0].rows[0]).toEqual(['007', '7', 'abc']);
  });
});

describe('dates', () => {
  const xml = `<sheetData><row>
    <c r="A1" s="1"><v>45292</v></c>
    <c r="B1" s="2"><v>0.5</v></c>
    <c r="C1" s="3"><v>45292.75</v></c>
    <c r="D1" s="4"><v>45292</v></c>
    <c r="E1" s="1"><v>-5</v></c>
    <c r="F1" s="1"><v>1</v></c>
    <c r="G1" s="9"><v>45292</v></c>
  </row></sheetData>`;

  it('shows date, time and custom formats, and leaves a number with a plain format alone', async () => {
    const { sheets } = await read([{ name: 'S', xml }], { styles: STYLES });
    expect(sheets[0].rows[0]).toEqual([
      '2024-01-01',
      '12:00:00',
      '2024-01-01 18:00:00',
      '45292',
      '-5',
      '1900-01-01',
      '45292',
    ]);
  });

  it('counts from 1904 when the workbook says so', async () => {
    const { sheets } = await read([{ name: 'S', xml }], { styles: STYLES, date1904: true });
    expect(sheets[0].rows[0][0]).toBe('2028-01-02');
    expect(sheets[0].rows[0][5]).toBe('1904-01-02');
  });

  it('shows the serial of a date that is out of range', async () => {
    const out = '<sheetData><row><c s="1"><v>99999999</v></c></row></sheetData>';
    const { sheets } = await read([{ name: 'S', xml: out }], { styles: STYLES });
    expect(sheets[0].rows[0]).toEqual(['99999999']);
  });
});

describe('merged cells', () => {
  it('shows the text once, in the first cell of the range', async () => {
    const xml = `<sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t>Title</t></is></c><c r="B1" t="inlineStr"><is><t>hidden</t></is></c><c r="C1"><v>1</v></c></row>
      <row r="2"><c r="A2"><v>2</v></c><c r="B2"><v>3</v></c></row>
    </sheetData><mergeCells count="1"><mergeCell ref="A1:B2"/></mergeCells>`;
    const { sheets } = await read([{ name: 'S', xml }]);
    expect(sheets[0].rows).toEqual([['Title', '', '1']]);
  });

  it('ignores a merge that lies outside the cells that are kept', async () => {
    const xml = `<sheetData><row><c><v>1</v></c></row></sheetData><mergeCells><mergeCell ref="Z50:AA60"/><mergeCell ref="A1"/></mergeCells>`;
    const { sheets } = await read([{ name: 'S', xml }]);
    expect(sheets[0].rows).toEqual([['1']]);
  });
});

describe('limits', () => {
  it('keeps 1,000 rows and says how many there are', async () => {
    const rows = Array.from(
      { length: 2500 },
      (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`
    ).join('');
    const { sheets } = await read([{ name: 'S', xml: `<sheetData>${rows}</sheetData>` }]);
    expect(sheets[0].rows).toHaveLength(1000);
    expect(sheets[0].rows[999]).toEqual(['999']);
    expect(sheets[0].totalRows).toBe(2500);
  });

  it('counts the rows of prefixed XML as well', () => {
    const rows = Array.from(
      { length: 1200 },
      (_, i) => `<x:row><x:c><x:v>${i}</x:v></x:c></x:row>`
    ).join('');
    const sheet = readSheet(`<x:sheetData>${rows}</x:sheetData>`, 'S', NONE);
    expect(sheet.rows).toHaveLength(1000);
    expect(sheet.totalRows).toBe(1200);
  });

  it('keeps 100 columns and says how many there are, also from the stated size', async () => {
    const cells = Array.from({ length: 130 }, (_, i) => `<c><v>${i}</v></c>`).join('');
    const { sheets } = await read([
      { name: 'S', xml: `<sheetData><row>${cells}</row></sheetData>` },
    ]);
    expect(sheets[0].rows[0]).toHaveLength(100);
    expect(sheets[0].totalColumns).toBe(130);
    const stated = readSheet('<dimension ref="A1:EZ5"/><sheetData/>', 'S', NONE);
    expect(stated.totalColumns).toBe(156);
  });

  it('reads at most 100 sheets and counts the rest', async () => {
    const sheets = Array.from({ length: 103 }, (_, i) => ({ name: `S${i}`, xml: '<sheetData/>' }));
    const workbook = await read(sheets);
    expect(workbook.sheets).toHaveLength(100);
    expect(workbook.skippedSheets).toBe(3);
  });

  it('leaves out hidden and very hidden sheets and counts them', async () => {
    const workbook = await read([
      { name: 'Shown', xml: '<sheetData><row><c><v>1</v></c></row></sheetData>' },
      { name: 'Secret', state: 'hidden', xml: '<sheetData/>' },
      { name: 'Deep', state: 'veryHidden', xml: '<sheetData/>' },
      { name: 'Also', state: 'visible', xml: '<sheetData/>' },
    ]);
    expect(workbook.sheets.map((s) => s.name)).toEqual(['Shown', 'Also']);
    expect(workbook.hiddenSheets).toBe(2);
    expect(workbook.skippedSheets).toBe(0);
  });

  it('shows the formula of a cell that has no saved result, as openpyxl writes them', async () => {
    const { sheets } = await read([
      {
        name: 'S',
        xml: `<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="C1"><f>A1+B1</f><v></v></c><c r="D1"><f>SUM(A1:B1)</f></c><c r="E1" t="str"><f>"x"&amp;A1</f><v></v></c><c r="F1"><f>A1*2</f><v>2</v></c></row></sheetData>`,
      },
    ]);
    // E1 is a text result that is empty, as Excel saves it: not a missing result
    expect(sheets[0].rows[0]).toEqual(['1', '2', '=A1+B1', '=SUM(A1:B1)', '', '2']);
  });

  it('shows the formula of a cell that shares one, moved to that cell', async () => {
    const { sheets } = await read([
      {
        name: 'S',
        xml: `<sheetData>
<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*$A$1</f></c><c r="C1"><f t="shared" ref="C1:D1" si="1">SUM(A1:B1)</f></c><c r="D1"><f t="shared" si="1"/></c></row>
<row r="2"><c r="A2"><v>2</v></c><c r="B2"><f t="shared" si="0"/></c></row>
<row r="3"><c r="A3"><v>3</v></c><c r="B3"><f t="shared" si="0"/><v>9</v></c><c r="C3"><f t="shared" si="7"/></c></row>
</sheetData>`,
      },
    ]);
    expect(sheets[0].rows[0]).toEqual(['1', '=A1*$A$1', '=SUM(A1:B1)', '=SUM(B1:C1)']);
    expect(sheets[0].rows[1]).toEqual(['2', '=A2*$A$1']);
    // a stored result is shown as it is; a shared formula whose first cell is unknown is not guessed
    expect(sheets[0].rows[2]).toEqual(['3', '9', '(formula)']);
  });

  it('shows (formula) for a shared formula that would move out of the sheet', async () => {
    const { sheets } = await read([
      {
        name: 'S',
        xml: `<sheetData><row r="1"><c r="A1"><f t="shared" ref="A1:A2" si="0">A1048576+1</f></c></row><row r="2"><c r="A2"><f t="shared" si="0"/></c></row></sheetData>`,
      },
    ]);
    expect(sheets[0].rows).toEqual([['=A1048576+1'], ['(formula)']]);
  });

  it('shows an empty sheet as no rows', async () => {
    const { sheets } = await read([{ name: 'Empty', xml: '<sheetData/>' }]);
    expect(sheets[0].rows).toEqual([]);
  });
});

describe('the parts of a workbook', () => {
  it('ignores a remote target and a sheet that is not there', async () => {
    const reply = await readSheetFile(
      xlsx([{ name: 'A', xml: '<sheetData><row><c><v>1</v></c></row></sheetData>' }], {
        files: {
          'xl/_rels/workbook.xml.rels':
            '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="http://evil/s.xml" TargetMode="External"/><Relationship Id="rId2" Type="x/worksheet" Target=""/></Relationships>',
        },
      })
    );
    expect(reply).toMatchObject({ ok: true, sheets: [] });
  });

  it('reads a workbook that has no styles, no shared strings and no relationships part', async () => {
    const reply = await readSheetFile(
      xlsx([{ name: 'A', xml: '<sheetData/>' }], {
        files: { 'xl/_rels/workbook.xml.rels': '<Relationships/>' },
      })
    );
    expect(reply).toMatchObject({ ok: true, sheets: [] });
  });

  it('refuses a sheet with a document type declaration', async () => {
    const reply = await readSheetFile(
      xlsx([{ name: 'A', xml: '<sheetData/>' }], {
        files: { 'xl/worksheets/sheet1.xml': '<!DOCTYPE x [<!ENTITY a "b">]><worksheet/>' },
      })
    );
    expect(reply).toEqual({ ok: false, code: 'doctype' });
  });
});

describe('elapsed time in a sheet', () => {
  it('shows 30 hours as 30:00, not as the clock time 06:00', async () => {
    const xml =
      '<sheetData><row><c s="1"><v>1.25</v></c><c s="2"><v>1.25</v></c><c s="1"><v>0.5</v></c></row></sheetData>';
    const { sheets } = await read([{ name: 'S', xml }], { styles: ELAPSED_AND_PERCENT });
    expect(sheets[0].rows[0]).toEqual(['30:00:00', '30:00:00', '12:00:00']);
  });
});

const bigRows = (count: number, columns: number) => {
  const cells = (r: number) =>
    Array.from(
      { length: columns },
      (_, c) => `<c r="${String.fromCharCode(65 + c)}${r}"><v>${r * 1000 + c + 0.12345}</v></c>`
    ).join('');
  return Array.from({ length: count }, (_, i) => `<row r="${i + 1}">${cells(i + 1)}</row>`).join(
    ''
  );
};

describe('a large sheet', () => {
  it('is shown from its first rows, though it unpacks to more than the limit', async () => {
    // 100,000 rows by 20 columns is about 90 MB of XML: more than may be unpacked in all
    const xml = `<dimension ref="A1:T100000"/><sheetData>${bigRows(100_000, 20)}</sheetData>`;
    const file = xlsx([{ name: 'Big', xml }]);
    const reply = await readSheetFile(file);
    if (!reply.ok) throw new Error(`failed: ${reply.code}`);
    const [sheet] = reply.sheets;
    expect(sheet.rows).toHaveLength(1000);
    expect(sheet.rows[0]).toHaveLength(20);
    expect(sheet.rows[999][0]).toBe('1000000.12345');
    expect(sheet.totalRows).toBe(100_000);
    expect(sheet.rowsAtLeast).toBe(false);
    expect(sheet.totalColumns).toBe(20);
  }, 60_000);

  it('says "more than 1,000 rows" when a large sheet does not state its size', async () => {
    const xml = `<sheetData>${bigRows(30_000, 20)}</sheetData>`;
    const reply = await readSheetFile(xlsx([{ name: 'Big', xml }]));
    if (!reply.ok) throw new Error(`failed: ${reply.code}`);
    expect(reply.sheets[0].rows).toHaveLength(1000);
    expect(reply.sheets[0].totalRows).toBe(1001);
    expect(reply.sheets[0].rowsAtLeast).toBe(true);
  }, 30_000);

  it('shows a workbook of 16 sheets that unpack to 87 MB, as XlsxWriter writes them', async () => {
    const xml = `<sheetData>${bigRows(9000, 20)}</sheetData>`;
    const sheets = Array.from({ length: 16 }, (_, i) => ({ name: `S${i + 1}`, xml }));
    const reply = await readSheetFile(xlsx(sheets));
    if (!reply.ok) throw new Error(`failed: ${reply.code}`);
    expect(reply.sheets).toHaveLength(16);
    expect(reply.sheets.every((sheet) => sheet.rows.length === 1000)).toBe(true);
  }, 60_000);

  it('shows all 100 sheets that may be shown when each has 1,200 ordinary rows', async () => {
    const xml = `<sheetData>${bigRows(1200, 6)}</sheetData>`;
    const sheets = Array.from({ length: 100 }, (_, i) => ({ name: `S${i + 1}`, xml }));
    const reply = await readSheetFile(xlsx(sheets));
    if (!reply.ok) throw new Error(`failed: ${reply.code}`);
    expect(reply.sheets).toHaveLength(100);
    expect(reply.sheets[99].rows).toHaveLength(1000);
  }, 60_000);

  it('counts the rows of a sheet that fits in one piece, with or without a stated size', async () => {
    const xml = `<sheetData>${bigRows(1500, 2)}</sheetData>`;
    const reply = await readSheetFile(xlsx([{ name: 'S', xml }]));
    if (!reply.ok) throw new Error(`failed: ${reply.code}`);
    expect(reply.sheets[0].totalRows).toBe(1500);
    expect(reply.sheets[0].rowsAtLeast).toBe(false);
  });

  it('does not unpack pictures, and still refuses a package with a VBA project', async () => {
    const picture = new Uint8Array(60 * 1024 * 1024);
    const ok = xlsx([{ name: 'S', xml: '<sheetData><row><c><v>1</v></c></row></sheetData>' }], {
      files: { 'xl/media/image1.png': picture, 'xl/drawings/drawing1.xml': '<a/>' },
    });
    const reply = await readSheetFile(ok);
    expect(reply.ok).toBe(true);
    const macros = xlsx([{ name: 'S', xml: '<sheetData/>' }], {
      files: { 'xl/vbaProject.bin': new Uint8Array(10) },
    });
    expect(await readSheetFile(macros)).toEqual({ ok: false, code: 'macros' });
  });

  it('still refuses a document type declaration in what is read, even in the first rows of a large sheet', async () => {
    const xml = `<sheetData>${bigRows(3000, 2)}</sheetData>`;
    const file = xlsx([{ name: 'S', xml }], {
      files: {
        'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><worksheet>${xml}</worksheet>`,
      },
    });
    expect(await readSheetFile(file)).toEqual({ ok: false, code: 'doctype' });
  });

  it('still limits what is really unpacked', async () => {
    const file = xlsx([{ name: 'S', xml: '<sheetData/>' }], {
      files: { 'xl/sharedStrings.xml': new Uint8Array(60 * 1024 * 1024) },
    });
    expect(await readSheetFile(file)).toEqual({ ok: false, code: 'too-large' });
  });
});

describe('percentages in a sheet', () => {
  it('shows 0.155 with the format 0.0% as 15.5%, and the built-in percent formats', async () => {
    const xml = `<sheetData><row>
      <c s="3"><v>0.155</v></c><c s="4"><v>0.5</v></c><c s="5"><v>0.12345</v></c>
      <c s="3"><v>1.2</v></c><c s="3"><v>-0.05</v></c><c s="0"><v>0.155</v></c>
    </row></sheetData>`;
    const { sheets } = await read([{ name: 'S', xml }], { styles: ELAPSED_AND_PERCENT });
    expect(sheets[0].rows[0]).toEqual(['15.5%', '50%', '12.35%', '120.0%', '-5.0%', '0.155']);
  });
});
