import { describe, expect, it } from 'vitest';
import { extractLeaveType, leaveIndicator, unknownLeaveIndicator } from '../src/leave-indicator';

function luminance(color: string): number {
  const channels = color.match(/\d+/g)?.map(Number);
  if (!channels || channels.length !== 3) throw new Error(`Invalid color: ${color}`);
  const linear = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

describe('leave indicators', () => {
  it('extracts matching types from live and admin descriptions without using unknown text', () => {
    expect(extractLeaveType("Avery Stone's Training is approved", 'Avery Stone')).toBe('Training');
    expect(extractLeaveType('Avery Stone is on leave [Training]', 'Avery Stone')).toBe('Training');
    expect(extractLeaveType('Avery Stone is on Training', 'Avery Stone')).toBe('Training');
    expect(extractLeaveType('You are on Holidays/Annual Leave', undefined)).toBe('Holidays/Annual Leave');
    expect(extractLeaveType('You are on Custom Days leave', undefined)).toBe('Custom Days leave');
    expect(extractLeaveType('YOU ARE ON   Training  ', undefined)).toBe('Training');
    expect(extractLeaveType('You are on leave [Training]', undefined)).toBe('Training');
    expect(extractLeaveType('You are on leave []', undefined)).toBeNull();
    expect(extractLeaveType('You are on leave [Training', undefined)).toBeNull();
    expect(extractLeaveType('You are on leave [Training] extra', undefined)).toBeNull();
    expect(extractLeaveType('You are on    ', undefined)).toBeNull();
    expect(extractLeaveType('Avery Stone on leave []', 'Avery Stone')).toBeNull();
    expect(extractLeaveType('Unrecognized description about Avery Stone', 'Avery Stone')).toBeNull();
  });

  it('keeps normalized colors and labels stable when new types are added', () => {
    const first = leaveIndicator('  Holidays/Annual  Leave ');
    const equivalent = leaveIndicator('holidays/annual leave');
    expect(first.key).toBe(equivalent.key);
    expect(first.style).toEqual(equivalent.style);
    expect(first.label).toBe('HA');
    const newType = leaveIndicator('Newly introduced leave');
    expect(newType.label).toBe('NI');
    expect(leaveIndicator('Holidays/Annual Leave').style).toEqual(first.style);
    expect(newType.style['--leave-color']).not.toBe(first.style['--leave-color']);
    expect(leaveIndicator('Training').style).toEqual({
      '--leave-color': 'rgb(81, 219, 219)',
      '--leave-stripe': 'rgb(159, 235, 235)',
      '--leave-text': '#000000',
    });
    expect(leaveIndicator('  ')).toEqual(unknownLeaveIndicator);
    expect(leaveIndicator('Ｆｕｌｌ　Ｔｉｍｅ').style).toEqual(leaveIndicator('full time').style);
  });

  it('keeps text readable on generated solid and striped colors', () => {
    for (let index = 0; index < 1000; index += 1) {
      const { style } = leaveIndicator(`custom leave type ${index}`);
      for (const background of [style['--leave-color'], style['--leave-stripe']]) {
        const value = luminance(background);
        const contrast = style['--leave-text'] === '#000000' ? (value + 0.05) / 0.05 : 1.05 / (value + 0.05);
        expect(contrast).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
