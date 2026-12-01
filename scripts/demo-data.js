/**
 * Demo listings for presentations and local development (roadmap A6).
 *
 * EVERYTHING HERE IS INVENTED by the team: the property names, the street
 * numbers, the prices, and the descriptions. Nothing was copied or scraped from
 * Zillow, Apartments.com, or any other site, and none of it describes a real
 * rental. The coordinates are points within a few miles of Santa Clara
 * University, chosen so the map and the distance filter have something to show.
 *
 * Money is in integer cents, like everywhere else in the app.
 * `scripts/seed-demo.js` reads this file; tests check it against the form rules.
 */

/** The landlord account that owns every demo property. */
export const DEMO_LANDLORD_EMAIL = 'demo-landlord@example.com';

const DEMO_NOTE = 'Demo listing: this place is invented for the class project.';
const SEPTEMBER = '2027-09-01';
const JUNE = '2027-06-15';

/** A unit with the listing that advertises it. */
const unit = (
  label,
  facts,
  title,
  description,
  { availableFrom = SEPTEMBER, leaseMonths = 12 } = {},
) => ({
  label,
  ...facts,
  listing: { title, description: `${description}\n\n${DEMO_NOTE}`, availableFrom, leaseMonths },
});

export const DEMO_PROPERTIES = [
  {
    name: 'Mission Oak House',
    address: '1418 Franklin St',
    city: 'Santa Clara',
    postalCode: '95050',
    latitude: 37.3521,
    longitude: -121.9442,
    description:
      'A two-storey house with a shared yard, a short walk from campus. (Demo property.)',
    units: [
      unit(
        'Whole house',
        {
          bedrooms: 4,
          beds: 5,
          bathrooms: 2,
          squareFeet: 1650,
          rentCents: 580000,
          utilitiesCents: 32000,
          parkingCents: 0,
        },
        '4-bedroom house, five minutes on foot',
        'Four bedrooms (one fits two people), two full baths, a big kitchen, and a yard with a picnic table. Washer and dryer in the garage. Driveway parking for two cars is included.',
      ),
    ],
  },
  {
    name: 'Bellomy Court',
    address: '915 Bellomy St',
    city: 'Santa Clara',
    postalCode: '95050',
    latitude: 37.3462,
    longitude: -121.9475,
    description: 'A small two-building apartment court around a shared patio. (Demo property.)',
    units: [
      unit(
        'Unit 3',
        {
          bedrooms: 2,
          beds: 3,
          bathrooms: 1,
          squareFeet: 820,
          rentCents: 315000,
          utilitiesCents: 14000,
          parkingCents: 7500,
        },
        'Bright 2-bedroom on a quiet street',
        'Upstairs corner unit with a balcony. One larger bedroom that two people can share and one single. Coin laundry on site. One assigned parking space for an extra monthly fee.',
      ),
      unit(
        'Unit 7',
        {
          bedrooms: 1,
          beds: 2,
          bathrooms: 1,
          squareFeet: 610,
          rentCents: 228000,
          utilitiesCents: 9000,
          parkingCents: 7500,
        },
        'Ground-floor 1-bedroom with a patio',
        'One bedroom that fits two, an updated kitchen, and a small private patio. Water and trash are included in the rent; electricity is separate.',
        { leaseMonths: 9 },
      ),
    ],
  },
  {
    name: 'The Alviso Lofts',
    address: '2260 Alviso St',
    city: 'Santa Clara',
    postalCode: '95050',
    latitude: 37.3558,
    longitude: -121.9365,
    description: 'Converted lofts with high ceilings above a row of shops. (Demo property.)',
    units: [
      unit(
        'Loft B',
        {
          bedrooms: 0,
          beds: 1,
          bathrooms: 1,
          squareFeet: 480,
          rentCents: 189500,
          utilitiesCents: 8500,
          parkingCents: 0,
        },
        'Studio loft for one, north of campus',
        'An open studio with a sleeping loft, tall windows, and a kitchenette. Bike storage in the lobby. No car parking, but the bus stops outside.',
      ),
      unit(
        'Loft E',
        {
          bedrooms: 2,
          beds: 4,
          bathrooms: 2,
          squareFeet: 1040,
          rentCents: 428000,
          utilitiesCents: 19000,
          parkingCents: 0,
        },
        '2-bedroom, 2-bath loft for up to four',
        'Two bedrooms that each fit two people, each with its own bathroom. In-unit washer and dryer. Good for a group of four who want to split evenly.',
      ),
    ],
  },
  {
    name: 'Park Avenue Flats',
    address: '702 Park Ave',
    city: 'San Jose',
    postalCode: '95126',
    latitude: 37.3441,
    longitude: -121.9318,
    description:
      'A three-storey building with an elevator and a shared roof deck. (Demo property.)',
    units: [
      unit(
        '2A',
        {
          bedrooms: 3,
          beds: 4,
          bathrooms: 2,
          squareFeet: 1180,
          rentCents: 465000,
          utilitiesCents: 21000,
          parkingCents: 10000,
        },
        '3-bedroom with a roof deck',
        'Three bedrooms, two baths, and a living room that gets afternoon sun. Access to the shared roof deck. Garage parking for one car for an extra monthly fee.',
      ),
    ],
  },
  {
    name: 'Scott Boulevard Cottages',
    address: '3105 Scott Blvd',
    city: 'Santa Clara',
    postalCode: '95054',
    latitude: 37.3605,
    longitude: -121.9501,
    description: 'Four small cottages behind a shared garden. (Demo property.)',
    units: [
      unit(
        'Cottage 2',
        {
          bedrooms: 1,
          beds: 2,
          bathrooms: 1,
          squareFeet: 560,
          rentCents: 215000,
          utilitiesCents: 11000,
          parkingCents: 0,
        },
        'Garden cottage for two',
        'A stand-alone one-bedroom cottage with its own front door and a shared vegetable garden. Street parking is easy. About a mile from campus by bike.',
        { availableFrom: JUNE },
      ),
    ],
  },
  {
    name: 'Guadalupe Row',
    address: '455 Hedding St',
    city: 'San Jose',
    postalCode: '95110',
    latitude: 37.3389,
    longitude: -121.9226,
    description: 'A row of townhouses near the river trail. (Demo property.)',
    units: [
      unit(
        'Townhouse 4',
        {
          bedrooms: 3,
          beds: 5,
          bathrooms: 2.5,
          squareFeet: 1420,
          rentCents: 498000,
          utilitiesCents: 26000,
          parkingCents: 0,
        },
        '3-bedroom townhouse for up to five',
        'Three floors: garage and laundry below, living room and kitchen in the middle, three bedrooms on top (two of them fit two people). The garage holds two cars and is included.',
      ),
    ],
  },
  {
    name: 'Diridon Yard Apartments',
    address: '88 Montgomery St',
    city: 'San Jose',
    postalCode: '95110',
    latitude: 37.3322,
    longitude: -121.9105,
    description: 'A newer building next to the train station. (Demo property.)',
    units: [
      unit(
        '512',
        {
          bedrooms: 2,
          beds: 2,
          bathrooms: 2,
          squareFeet: 930,
          rentCents: 349000,
          utilitiesCents: 16000,
          parkingCents: 12500,
        },
        '2-bedroom by the station, one stop from campus',
        'Two bedrooms and two baths on the fifth floor, with a gym and a study room downstairs. The train to the Santa Clara station takes four minutes. Garage parking costs extra.',
      ),
      unit(
        '214',
        {
          bedrooms: 1,
          beds: 1,
          bathrooms: 1,
          squareFeet: 590,
          rentCents: 239500,
          utilitiesCents: 10000,
          parkingCents: 12500,
        },
        '1-bedroom for one, with a study room downstairs',
        'A quiet one-bedroom facing the courtyard. Dishwasher and in-unit laundry. Best for one person who wants their own place.',
        { leaseMonths: 6 },
      ),
    ],
  },
  {
    name: 'Agnew Park Duplex',
    address: '4020 Agnew Rd',
    city: 'Santa Clara',
    postalCode: '95054',
    latitude: 37.3712,
    longitude: -121.9634,
    description: 'A duplex on a residential street, farther out but cheaper. (Demo property.)',
    units: [
      unit(
        'Left side',
        {
          bedrooms: 3,
          beds: 4,
          bathrooms: 1.5,
          squareFeet: 1210,
          rentCents: 372000,
          utilitiesCents: 22000,
          parkingCents: 0,
        },
        'Affordable 3-bedroom, two miles out',
        'Half of a duplex with three bedrooms, a fenced yard, and a driveway. It is a 12-minute bike ride or a short bus trip to campus, and the rent is lower for it.',
      ),
    ],
  },
];
