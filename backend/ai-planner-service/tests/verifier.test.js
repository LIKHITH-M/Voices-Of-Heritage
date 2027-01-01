const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_THRESHOLDS,
  verifyItinerary,
  verifyConstraints,
} = require('../src/depkg/engine/verifier');

test('uses unified strict thresholds (50km, 12h max, 10h warning)', () => {
  assert.equal(DEFAULT_THRESHOLDS.MAX_TRANSIT_DISTANCE_KM, 50);
  assert.equal(DEFAULT_THRESHOLDS.MAX_DAILY_HOURS, 12.0);
  assert.equal(DEFAULT_THRESHOLDS.WARNING_DAILY_HOURS, 10.0);
});

test('passes a valid, compact Hampi itinerary with metrics', () => {
  const result = verifyItinerary({
    itinerary: [
      {
        day: 1,
        activities: [
          {
            siteId: 'hampi_virupaksha',
            time: '09:00',
            activity: 'Virupaksha Temple',
            duration: 2,
            cost: { amount: 40 },
            location: { name: 'Virupaksha Temple', coordinates: { lat: 15.3353, lng: 76.4599 } },
          },
          {
            siteId: 'hampi_vitthala',
            time: '17:00',
            activity: 'Vitthala Temple Sunset',
            duration: 2.5,
            cost: { amount: 40 },
            location: { name: 'Vitthala Temple', coordinates: { lat: 15.3436, lng: 76.477 } },
          },
        ],
      },
    ],
  });

  assert.equal(result.passed, true);
  assert.equal(result.failures.length, 0);
  assert.equal(result.score, 5);
  assert.equal(result.metrics.totalEstimatedCost, 80);
  assert.equal(result.metrics.constraintSatisfactionRate, 1);
  assert.ok(result.metrics.spatioTemporalEfficiency > 0.8);
});

test('fails on empty or non-object itinerary with score 0', () => {
  assert.equal(verifyItinerary(null).passed, false);
  assert.equal(verifyItinerary(null).score, 0);
  assert.equal(verifyItinerary({ itinerary: [] }).passed, false);
});

test('fails on duplicate sites and repetitive evenings across days', () => {
  const result = verifyItinerary({
    itinerary: [
      {
        day: 1,
        activities: [
          { siteId: 's1', time: '09:00', activity: 'Lotus Mahal', duration: 2, location: { name: 'Lotus Mahal' } },
          { time: '17:30', activity: 'Sunset Bazaar Walk', duration: 1.5, location: { name: 'Bazaar' } },
        ],
      },
      {
        day: 2,
        activities: [
          { siteId: 's1', time: '09:00', activity: 'Lotus Mahal', duration: 2, location: { name: 'Lotus Mahal' } },
          { time: '17:30', activity: 'Sunset Bazaar Walk', duration: 1.5, location: { name: 'Old Bazaar' } },
        ],
      },
    ],
  });

  assert.equal(result.passed, false);
  assert.ok(result.failures.some((f) => f.startsWith('DUPLICATE:')));
  assert.ok(result.failures.some((f) => f.startsWith('REPETITIVE_EVENING:')));
});

test('fails when consecutive stops exceed 50km', () => {
  const result = verifyItinerary({
    itinerary: [
      {
        day: 1,
        activities: [
          { activity: 'Hampi', duration: 2, location: { coordinates: { lat: 15.335, lng: 76.462 } } },
          { activity: 'Badami', duration: 2, location: { coordinates: { lat: 15.92, lng: 75.68 } } },
        ],
      },
    ],
  });

  assert.equal(result.passed, false);
  assert.ok(result.failures.some((f) => f.startsWith('EXCESSIVE_DISTANCE:')));
});

test('warns above 10h and fails above 12h daily load', () => {
  const tight = verifyItinerary({
    itinerary: [
      {
        day: 1,
        activities: [
          { activity: 'Stop A', duration: 5, location: { name: 'A' } },
          { activity: 'Stop B', duration: 5.5, location: { name: 'B' } },
        ],
      },
    ],
  });
  assert.equal(tight.passed, true);
  assert.ok(tight.warnings.some((w) => w.includes('tightly scheduled')));

  const overloaded = verifyItinerary({
    itinerary: [
      {
        day: 1,
        activities: [
          { activity: 'Stop A', duration: 6.5, location: { name: 'A' } },
          { activity: 'Stop B', duration: 6, location: { name: 'B' } },
        ],
      },
    ],
  });
  assert.equal(overloaded.passed, false);
  assert.ok(overloaded.failures.some((f) => f.includes('exceeds 12h limit')));
});

test('warns on avoided preference conflicts and budget overruns', () => {
  const result = verifyConstraints(
    {
      itinerary: [
        {
          day: 1,
          activities: [
            { activity: 'Crowded Bus Tour', duration: 2, cost: { amount: 1500 }, location: { name: 'City Center' } },
          ],
        },
      ],
    },
    {
      avoidedPreferences: [{ value: 'crowded' }],
      budgetMax: 1000,
    }
  );

  assert.equal(result.passed, true);
  assert.ok(result.warnings.some((w) => w.includes('avoided preference')));
  assert.ok(result.warnings.some((w) => w.includes('exceeds target budget')));
});
