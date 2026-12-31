import { describe, expect, it } from 'vitest';
import { moveFormula } from './sharedFormula';

describe('moving a formula to another cell', () => {
  it('moves relative references and keeps absolute ones', () => {
    expect(moveFormula('A1+B1', 2, 0)).toBe('A3+B3');
    expect(moveFormula('A1+B1', 0, 1)).toBe('B1+C1');
    expect(moveFormula('$A$1+A1', 3, 3)).toBe('$A$1+D4');
    expect(moveFormula('$A1+B$1', 2, 2)).toBe('$A3+D$1');
  });

  it('moves both ends of a range, and ranges of whole columns and rows', () => {
    expect(moveFormula('SUM(A1:B2)', 1, 1)).toBe('SUM(B2:C3)');
    expect(moveFormula('SUM($A1:B$2)', 1, 1)).toBe('SUM($A2:C$2)');
    expect(moveFormula('SUM(A:B)', 0, 1)).toBe('SUM(B:C)');
    expect(moveFormula('SUM($A:B)', 0, 1)).toBe('SUM($A:C)');
    expect(moveFormula('SUM(2:3)', 2, 0)).toBe('SUM(4:5)');
    expect(moveFormula('SUM($2:3)', 2, 0)).toBe('SUM($2:5)');
  });

  it('writes columns past Z as letters', () => {
    expect(moveFormula('Z1', 0, 1)).toBe('AA1');
    expect(moveFormula('AZ9', 0, 1)).toBe('BA9');
  });

  it('leaves text, function names, names and table references alone', () => {
    expect(moveFormula('"A1"&A1', 1, 0)).toBe('"A1"&A2');
    expect(moveFormula('"say ""B2"""&B2', 1, 0)).toBe('"say ""B2"""&B3');
    expect(moveFormula('LOG10(A1)+ATAN2(A1,B1)', 1, 0)).toBe('LOG10(A2)+ATAN2(A2,B2)');
    expect(moveFormula('rate_A1+A1', 1, 0)).toBe('rate_A1+A2');
    expect(moveFormula('Table1[Col A1]+A1', 1, 0)).toBe('Table1[Col A1]+A2');
    expect(moveFormula('TOTAL2024X+A1', 1, 0)).toBe('TOTAL2024X+A2');
  });

  it('moves a reference that names a sheet, and keeps the name', () => {
    expect(moveFormula('Sheet2!A1+Sheet2!$B$2', 1, 1)).toBe('Sheet2!B2+Sheet2!$B$2');
    expect(moveFormula("'My A1 Sheet'!A1", 1, 0)).toBe("'My A1 Sheet'!A2");
  });

  it('gives null when a reference would leave the sheet, which Excel shows as #REF!', () => {
    expect(moveFormula('A1', -1, 0)).toBeNull();
    expect(moveFormula('B1', 0, -2)).toBeNull();
    expect(moveFormula('A1048576', 1, 0)).toBeNull();
    expect(moveFormula('XFD1', 0, 1)).toBeNull();
    expect(moveFormula('SUM(A:A)', 0, -1)).toBeNull();
  });
});
