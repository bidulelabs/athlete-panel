import { expect, it } from 'vitest';
import { markerLanes } from '../../plugins/training/marker-lanes';

it('separates same-day and adjacent hit areas without shifting dates or keyboard order', () => {
  const positions = [60, 10, 10, 11];
  const narrow = markerLanes(positions, 300);
  expect(narrow.marks.map((m) => m.left)).toEqual(positions);
  expect(narrow.marks.map((m) => m.row)).toEqual([0, 0, 1, 2]);
  expect(markerLanes([10, 20], 460).lanes).toBe(1);
});

it('keeps the selected race visible and bounds the chart in crowded seasons', () => {
  const { lanes, marks } = markerLanes([10, 11, 12, 13, 13, 75], 300, 4);
  expect(lanes).toBe(4);
  expect(marks.map((m) => m.row)).toEqual([2, 3, 3, 1, 0, 0]);
  expect(markerLanes(Array(100).fill(60), 320, 99).marks[99]?.row).toBe(0);
});
