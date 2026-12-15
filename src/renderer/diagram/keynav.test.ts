// Arrow-key navigation picks the nearest node in the pressed direction.
import { describe, expect, it } from 'vitest';
import { arrowDir, moveSelection, nearestAny, nearestInDirection, readingOrder, stepDelta, type Box } from './keynav';

const box = (id: string, x: number, y: number, w = 48, h = 48): Box => ({ id, x, y, w, h });

// A small diagram: two controls on the left, Add in the middle, an indicator on the right, a note far below.
const a = box('a', 0, 0);
const b = box('b', 0, 100);
const add = box('add', 200, 40);
const out = box('out', 400, 40);
const low = box('low', 210, 400);
const all = [a, b, add, out, low];

describe('nearestInDirection', () => {
  it('goes to the node straight ahead', () => {
    expect(nearestInDirection(add, all, 'right')).toBe('out');
    expect(nearestInDirection(out, all, 'left')).toBe('add');
    expect(nearestInDirection(a, all, 'down')).toBe('b');
    expect(nearestInDirection(b, all, 'up')).toBe('a');
  });

  it('weights sideways distance, so a node ahead beats a closer one off to the side', () => {
    const near = box('near', 120, 300);   // closer in x than far, but far off the row
    const far = box('far', 300, 0);
    expect(nearestInDirection(a, [a, near, far], 'right')).toBe('far');
  });

  it('returns null when nothing lies that way', () => {
    expect(nearestInDirection(a, all, 'left')).toBeNull();
    expect(nearestInDirection(a, all, 'up')).toBeNull();
    expect(nearestInDirection(out, all, 'right')).toBeNull();
  });

  it('never picks the node itself, nor one at the same centre', () => {
    const twin = box('twin', 0, 0);
    expect(nearestInDirection(a, [a, twin], 'right')).toBeNull();
    expect(nearestInDirection(a, [a], 'down')).toBeNull();
  });

  it('breaks ties in reading order', () => {
    const up = box('up', 200, -100);
    const down = box('down', 200, 100);
    expect(nearestInDirection(a, [a, down, up], 'right')).toBe('up');
  });

  it('compares nested nodes by their absolute boxes', () => {
    const loop = box('loop', 100, 0, 320, 200);
    const inner = box('loop/n1', 140, 60);
    expect(nearestInDirection(a, [a, loop, inner], 'right')).toBe('loop/n1');
  });
});

describe('moveSelection', () => {
  it('starts at the first node in reading order when nothing is selected', () => {
    expect(moveSelection(null, all, 'down')).toBe('a');
    expect(moveSelection('gone', all, 'right')).toBe('a');
    expect(moveSelection(null, [], 'right')).toBeNull();
  });

  it('moves from the current node', () => {
    expect(moveSelection('a', all, 'right')).toBe('add');
    expect(moveSelection('add', all, 'down')).toBe('low');
  });
});

describe('reading order and helpers', () => {
  it('reads rows top to bottom and left to right, with a row tolerance of half the shorter height', () => {
    const r1 = box('r1', 300, 10);
    const r0 = box('r0', 0, 0);
    const r2 = box('r2', 100, 80);
    expect(readingOrder([r2, r1, r0]).map((x) => x.id)).toEqual(['r0', 'r1', 'r2']);
  });

  it('nearestAny picks the closest centre', () => {
    expect(nearestAny(add, all)).toBe('out');   // 200 away, a is 204
    expect(nearestAny(a, [a])).toBeNull();
  });

  it('maps arrow keys and grid steps', () => {
    expect(arrowDir('ArrowLeft')).toBe('left');
    expect(arrowDir('ArrowDown')).toBe('down');
    expect(arrowDir('a')).toBeNull();
    expect(stepDelta('up', 8)).toEqual({ dx: 0, dy: -8 });
    expect(stepDelta('right', 8)).toEqual({ dx: 8, dy: 0 });
  });
});
