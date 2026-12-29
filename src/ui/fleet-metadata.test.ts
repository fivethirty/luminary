import { describe, expect, test } from 'bun:test';
import { ShipType } from '@calc/ship';
import {
  baseFleetName,
  deriveFleetNames,
  deriveShortFleetNames,
  fleetColor,
  fleetRoleName,
  MAX_FLEETS,
} from './fleet-metadata';

describe('fleet naming metadata', () => {
  test('names defender and attacker roles from fleet position', () => {
    expect(fleetRoleName(0, 2)).toBe('Defender');
    expect(fleetRoleName(1, 2)).toBe('Attacker');
    expect(fleetRoleName(1, 3)).toBe('Attacker 1');
    expect(fleetRoleName(2, 3)).toBe('Attacker 2');
  });

  test('prefers the NPC and faction display names', () => {
    expect(
      baseFleetName(
        { factionId: 'terran', shipTypes: [{ type: ShipType.Ancient }] },
        0,
        2
      )
    ).toBe('The Ancients');
    expect(baseFleetName({ factionId: 'terran', shipTypes: [] }, 1, 2)).toBe(
      'Terran'
    );
  });

  test('adds stable suffixes only to duplicate base names', () => {
    expect(
      deriveFleetNames([
        { factionId: '', shipTypes: [] },
        { factionId: 'terran', shipTypes: [] },
        { factionId: 'terran', shipTypes: [] },
      ])
    ).toEqual(['Defender', 'Terran 1', 'Terran 2']);
  });

  test('derives unique shortened faction names', () => {
    expect(
      deriveShortFleetNames([
        { factionId: '', shipTypes: [] },
        { factionId: 'terran', shipTypes: [] },
        { factionId: 'terran', shipTypes: [] },
      ])
    ).toEqual(['Defender', 'Terran 1', 'Terran 2']);
  });
});

test('gives every fleet in a full battle its own color', () => {
  const colors = Array.from({ length: MAX_FLEETS }, (_, i) => fleetColor(i));
  expect(new Set(colors.map(({ color }) => color)).size).toBe(MAX_FLEETS);
});

test('keeps dark header text readable on every fleet color', () => {
  for (let index = 0; index < MAX_FLEETS; index++) {
    const { color } = fleetColor(index);
    const [red, green, blue] = [1, 3, 5].map((start) => {
      const channel = parseInt(color.slice(start, start + 2), 16) / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    // Luminance of the title color, --color-on-accent (#16161e).
    const title = 0.0084;
    // The WCAG AA minimum for normal text.
    expect((luminance + 0.05) / (title + 0.05)).toBeGreaterThanOrEqual(4.5);
  }
});
