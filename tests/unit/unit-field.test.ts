import { describe, expect, it } from 'vitest';
import {
  storedFromUnitField,
  unitFieldText,
  unitFieldTextKeepingTyped,
} from '../../plugins/training/unit-field';

const mile = 1609.344;

describe('workout distance field', () => {
  it('keeps the stored meters when the shown value is submitted unchanged', () => {
    expect(unitFieldText(5000, mile)).toBe('3.107');
    expect(storedFromUnitField('3.107', 5000, mile)).toBe(5000);
    expect(storedFromUnitField('5.123', 5123.4567, 1000)).toBe(5123.4567);
  });

  it('converts an edited value and clears an emptied one', () => {
    expect(storedFromUnitField('3', 5000, mile)).toBe(3 * mile);
    expect(storedFromUnitField('2', null, 1000)).toBe(2000);
    expect(storedFromUnitField('', 5000, mile)).toBeNull();
  });
});

describe('workout duration field', () => {
  it('keeps the stored seconds when the shown minutes are submitted unchanged', () => {
    expect(unitFieldText(31, 60)).toBe('0.517');
    expect(storedFromUnitField('0.517', 31, 60)).toBe(31);
  });

  it('converts edited minutes and clears an emptied field', () => {
    expect(storedFromUnitField('0.5', 31, 60)).toBe(30);
    expect(storedFromUnitField('45', null, 60)).toBe(2700);
    expect(storedFromUnitField('', 31, 60)).toBeNull();
  });
});

describe('interval step duration field', () => {
  it('keeps the minutes being typed when their seconds are stored', () => {
    expect(unitFieldTextKeepingTyped('0.03', 0.03 * 60, 60)).toBe('0.03');
    expect(unitFieldTextKeepingTyped('', 0, 60)).toBe('');
  });

  it('shows below-minimum minutes in full when the row is mounted again', () => {
    expect(unitFieldTextKeepingTyped('', 0.0099 * 60, 60)).toBe('0.0099');
    expect(unitFieldTextKeepingTyped('', 0.03 * 60, 60)).toBe('0.03');
  });

  it('never shows a stored duration below the minimum as the minimum', () => {
    const storedSeconds = 0.0099999999999 * 60;
    expect(storedSeconds).toBeLessThan(0.6);
    expect(Number(unitFieldTextKeepingTyped('', storedSeconds, 60))).toBeLessThan(0.01);
  });

  it('shows the stored minutes when the step changed elsewhere', () => {
    expect(unitFieldTextKeepingTyped('0.03', 300, 60)).toBe('5');
    expect(unitFieldTextKeepingTyped('', 300, 60)).toBe('5');
  });
});

describe('workout elevation field', () => {
  const foot = 0.3048;

  it('keeps the stored meters when the shown feet are submitted unchanged', () => {
    expect(unitFieldText(100, foot)).toBe('328.084');
    expect(storedFromUnitField('328.084', 100, foot)).toBe(100);
    expect(unitFieldText(800, 1)).toBe('800');
    expect(storedFromUnitField('800', 800, 1)).toBe(800);
  });

  it('converts edited feet exactly and clears an emptied field', () => {
    expect(storedFromUnitField('400', 100, foot)).toBe(121.92);
    expect(storedFromUnitField('', 100, foot)).toBeNull();
  });
});
