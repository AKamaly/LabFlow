import { describe, expect, it } from 'vitest';
import { colorAt, gradientCss, intensityPixels, matrixHeight, scaleT, toMatrix } from './colormap';
import { matrixCsv, seriesCsv } from './csv';
import { digitalLength, digitalLines, digitalWordAt } from './digital';
import { graphSeries } from './plots';

describe('colour mapping', () => {
  it('maps 0 and 1 to the ends of each map, clamping outside', () => {
    expect(colorAt(0, 'gray')).toEqual([0, 0, 0]);
    expect(colorAt(1, 'gray')).toEqual([255, 255, 255]);
    expect(colorAt(0.5, 'gray')).toEqual([128, 128, 128]);
    expect(colorAt(-3, 'viridis')).toEqual([68, 1, 84]);
    expect(colorAt(7, 'viridis')).toEqual([253, 231, 37]);
  });
  it('places values on the colour scale, linear or by decade', () => {
    expect(scaleT(5, { min: 0, max: 10 }, false)).toBe(0.5);
    expect(scaleT(50, { min: 0, max: 10 }, false)).toBe(1);
    expect(scaleT(10, { min: 1, max: 100 }, true)).toBeCloseTo(0.5);
    expect(scaleT(NaN, { min: 0, max: 1 }, false)).toBeNaN();
  });
  it('turns a 2D array into pixels: rows are x, y index 0 at the bottom, empty cells transparent', () => {
    const m = toMatrix([[0, 10], [5]]);
    expect(matrixHeight(m)).toBe(2);
    const img = intensityPixels(m, { min: 0, max: 10 }, false, 'gray');
    expect(img.w).toBe(2);
    expect(img.h).toBe(2);
    const px = (x: number, y: number) => Array.from(img.data.slice((y * img.w + x) * 4, (y * img.w + x) * 4 + 4));
    expect(px(0, 1)).toEqual([0, 0, 0, 255]);         // m[0][0] = 0, bottom left
    expect(px(0, 0)).toEqual([255, 255, 255, 255]);   // m[0][1] = 10, top left
    expect(px(1, 1)).toEqual([128, 128, 128, 255]);   // m[1][0] = 5
    expect(px(1, 0)).toEqual([0, 0, 0, 0]);           // m[1][1] missing
  });
  it('makes a CSS gradient for the colour scale legend and rejects non-matrices', () => {
    expect(gradientCss('gray', 2)).toBe('linear-gradient(0deg,rgb(0, 0, 0) 0%,rgb(128, 128, 128) 50%,rgb(255, 255, 255) 100%)');
    expect(toMatrix([1, 2])).toEqual([]);
    expect(toMatrix([[true, false]])).toEqual([[1, 0]]);
  });
});

describe('digital lines', () => {
  it('reads a 2D array as one line per row and integer words as bits', () => {
    expect(digitalLines([[true, false], [0, 3]])).toEqual([[1, 0], [0, 1]]);
    expect(digitalLines([1, 2, 3], 2)).toEqual([[1, 0, 1], [0, 1, 1]]);
    expect(digitalLines([true, false])).toEqual([[1, 0]]);
    expect(digitalLines('x')).toEqual([]);
    const l = digitalLines([5, 6], 3);
    expect(digitalLength(l)).toBe(2);
    expect(digitalWordAt(l, 0)).toBe(5);
    expect(digitalWordAt(l, 1)).toBe(6);
  });
});

describe('CSV export', () => {
  it('writes one x column for plots on the same x', () => {
    const s = graphSeries('graph', [[1, 2], [3, 4]]);
    expect(seriesCsv(s, ['Vin', 'Vout'], 'Time (s)')).toBe('Time (s),Vin,Vout\n0,1,3\n1,2,4\n');
  });
  it('writes x and y pairs for plots on different x, padded, with quoting', () => {
    const s = graphSeries('xyGraph', [{ x: [0, 1], y: [2, 3] }, { x: [5], y: [6] }]);
    expect(seriesCsv(s, ['a,b', 'c'], 'x')).toBe('"a,b x","a,b",c x,c\n0,2,5,6\n1,3,,\n');
  });
  it('writes a matrix as rows; NaN as an empty cell', () => {
    expect(matrixCsv([[1, NaN], [3, 4]])).toBe('1,\n3,4\n');
    expect(seriesCsv([], [], 'x')).toBe('');
  });
});
