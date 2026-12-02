/**
 * Distances on the map (roadmap A5). Everything is worked out on the server from
 * the latitude and longitude stored on a property; the browser never does the math.
 */

/** Santa Clara University (the Mission Church), the point "distance from campus" is measured from. */
export const SCU_LOCATION = Object.freeze({ lat: 37.3496, lng: -121.939 });

const EARTH_RADIUS_MILES = 3958.8;
const toRadians = (degrees) => (degrees * Math.PI) / 180;

/**
 * The straight-line ("as the crow flies") distance between two points, in miles,
 * using the haversine formula for a sphere. It is not a walking or driving distance.
 * @param {{ lat: number, lng: number }} a
 * @param {{ lat: number, lng: number }} b
 * @returns {number}
 */
export function haversineMiles(a, b) {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(h));
}

/** Exact miles from SCU, or null when the place has no coordinates. */
export function exactMilesFromScu(latitude, longitude) {
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  return haversineMiles(SCU_LOCATION, { lat: latitude, lng: longitude });
}

/** Miles from SCU rounded to one decimal place (for showing), or null without coordinates. */
export function milesFromScu(latitude, longitude) {
  const miles = exactMilesFromScu(latitude, longitude);
  return miles === null ? null : Math.round(miles * 10) / 10;
}
