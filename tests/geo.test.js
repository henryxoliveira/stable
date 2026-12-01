/** Unit tests for the distance math (no database, no HTTP). */
import { describe, expect, it } from 'vitest';
import { SCU_LOCATION, haversineMiles, milesFromScu } from '../src/utils/geo.js';

const DIRIDON = { lat: 37.3297, lng: -121.9026 }; // San Jose Diridon station

describe('haversineMiles()', () => {
  it('SCU to San Jose Diridon is about 2.43 miles', () => {
    expect(haversineMiles(SCU_LOCATION, DIRIDON)).toBeCloseTo(2.43, 1);
    expect(Math.abs(haversineMiles(SCU_LOCATION, DIRIDON) - 2.4267)).toBeLessThan(0.005);
  });

  it('is 0 for the same point and the same in both directions', () => {
    expect(haversineMiles(SCU_LOCATION, SCU_LOCATION)).toBe(0);
    expect(haversineMiles(DIRIDON, SCU_LOCATION)).toBe(haversineMiles(SCU_LOCATION, DIRIDON));
  });

  it('handles long distances: SCU to New York City is about 2,550 miles', () => {
    const miles = haversineMiles(SCU_LOCATION, { lat: 40.7128, lng: -74.006 });
    expect(miles).toBeGreaterThan(2500);
    expect(miles).toBeLessThan(2600);
  });
});

describe('milesFromScu()', () => {
  it('rounds to one decimal place', () => {
    expect(milesFromScu(DIRIDON.lat, DIRIDON.lng)).toBe(2.4);
    expect(milesFromScu(SCU_LOCATION.lat, SCU_LOCATION.lng)).toBe(0);
  });

  it('is null when a place has no coordinates', () => {
    expect(milesFromScu(null, null)).toBeNull();
    expect(milesFromScu(undefined, -121.9)).toBeNull();
    expect(milesFromScu(37.3, null)).toBeNull();
  });
});
