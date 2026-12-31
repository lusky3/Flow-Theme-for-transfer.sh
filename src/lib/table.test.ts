import { describe, expect, it } from 'vitest';
import { MAX_COLUMNS, MAX_ROWS, detectDelimiter, parseTable, shorten } from './table';

const rowsOf = (text: string, preferred?: string) => parseTable(text, preferred)?.rows;

describe('parseTable', () => {
  it('reads plain rows', () => {
    expect(rowsOf('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('reads quoted fields with separators, doubled quotes and line breaks inside', () => {
    expect(rowsOf('name,note\n"Smith, J","said ""hi"""\n"two\nlines",x\n')).toEqual([
      ['name', 'note'],
      ['Smith, J', 'said "hi"'],
      ['two\nlines', 'x'],
    ]);
  });

  it('reads CRLF and CR line ends, and a last row without one', () => {
    expect(rowsOf('a,b\r\n1,2\r\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
    expect(rowsOf('a,b\r1,2\r')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps a line break inside quotes as it was written, CRLF included', () => {
    expect(rowsOf('a,b\r\n"x\r\ny",z\r\n')?.[1]).toEqual(['x\r\ny', 'z']);
  });

  it('drops a byte order mark', () => {
    expect(rowsOf('﻿a,b\n1,2')?.[0]).toEqual(['a', 'b']);
  });

  it('keeps empty fields, a trailing separator and short or long rows', () => {
    expect(rowsOf('a,b,c\n1,,3\n4,\n5,6,7,8\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
      ['4', ''],
      ['5', '6', '7', '8'],
    ]);
  });

  it('skips empty lines', () => {
    expect(rowsOf('a,b\n\n1,2\n\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps text after a closing quote', () => {
    expect(rowsOf('"a"b,c\n1,2')?.[0]).toEqual(['ab', 'c']);
  });

  it('detects semicolons and tabs from the first rows', () => {
    expect(parseTable('a;b;c\n1;2;3')?.delimiter).toBe(';');
    expect(rowsOf('a;b;c\n1,5;2;3')?.[1]).toEqual(['1,5', '2', '3']);
    expect(parseTable('a\tb\n1\t2')?.delimiter).toBe('\t');
    expect(detectDelimiter('a,b\n1,2', '\t')).toBe(',');
    expect(detectDelimiter('a\tb\n1\t2', ',')).toBe('\t');
  });

  it('ignores separators inside quotes when it detects the separator', () => {
    expect(parseTable('"a;b;c;d",e\n"1;2;3;4",5')?.delimiter).toBe(',');
  });

  it('prefers the separator of the file type when two fit equally, and a single column when none does', () => {
    expect(parseTable('a,b\tc\n1,2\t3', '\t')?.delimiter).toBe('\t');
    expect(rowsOf('one\ntwo\nthree')).toEqual([['one'], ['two'], ['three']]);
    expect(parseTable('one\ntwo', '\t')?.delimiter).toBe('\t');
  });

  it('is not a table when it is empty or a quote never ends', () => {
    expect(parseTable('')).toBeNull();
    expect(parseTable('\n\n')).toBeNull();
    expect(parseTable('a,b\n"never closed,1\n2,3')).toBeNull();
    expect(parseTable('"open')).toBeNull();
  });

  it('keeps 1,000 rows and 100 columns, and counts the rest', () => {
    const wide = Array.from({ length: 150 }, (_, i) => `c${i}`).join(',');
    const text = Array.from({ length: 1500 }, () => wide).join('\n');
    const table = parseTable(text);
    expect(table?.rows).toHaveLength(MAX_ROWS);
    expect(table?.rows[0]).toHaveLength(MAX_COLUMNS);
    expect(table?.totalRows).toBe(1500);
    expect(table?.totalColumns).toBe(150);
  });
});

describe('shorten', () => {
  it('cuts a long cell and marks it, and leaves a short one alone', () => {
    expect(shorten('abc', 5)).toBe('abc');
    expect(shorten('abcdef', 3)).toBe('abc…');
  });

  it('does not cut a character that is two code units in the middle', () => {
    expect(shorten('ab\u{1F600}cd', 3)).toBe('ab…');
  });
});
