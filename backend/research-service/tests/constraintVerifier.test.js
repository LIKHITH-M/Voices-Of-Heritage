const {
  DEFAULT_THRESHOLDS,
  verifyConstraints,
  verifyItinerary,
} = require('../src/engine/constraintVerifier');

describe('research-service shared constraint verifier', () => {
  test('enforces unified strict thresholds (50km, 12h max, 10h warning)', () => {
    expect(DEFAULT_THRESHOLDS.MAX_TRANSIT_DISTANCE_KM).toBe(50);
    expect(DEFAULT_THRESHOLDS.MAX_DAILY_HOURS).toBe(12.0);
    expect(DEFAULT_THRESHOLDS.WARNING_DAILY_HOURS).toBe(10.0);
  });

  test('fails on transit distance over 50km and duplicate stops', () => {
    const res = verifyConstraints({
      itinerary: [
        {
          day: 1,
          activities: [
            { siteId: 's1', activity: 'Hampi', duration: 2, location: { coordinates: { lat: 15.335, lng: 76.462 } } },
            { siteId: 's2', activity: 'Badami', duration: 2, location: { coordinates: { lat: 15.92, lng: 75.68 } } },
          ],
        },
        {
          day: 2,
          activities: [
            { siteId: 's1', activity: 'Hampi', duration: 2, location: { name: 'Hampi' } },
          ],
        },
      ],
    });
    expect(res.passed).toBe(false);
    expect(res.failures.some((f) => f.startsWith('EXCESSIVE_DISTANCE:'))).toBe(true);
    expect(res.failures.some((f) => f.startsWith('DUPLICATE:'))).toBe(true);
  });

  test('exposes verifyItinerary adapter and spatio-temporal metrics', () => {
    const res = verifyItinerary({
      itinerary: [
        {
          day: 1,
          activities: [
            { siteId: 'h1', activity: 'Virupaksha Temple', duration: 2, cost: { amount: 40 }, location: { coordinates: { lat: 15.3353, lng: 76.4599 } } },
            { siteId: 'h2', activity: 'Hemakuta Hill', duration: 1.5, cost: { amount: 0 }, location: { coordinates: { lat: 15.333, lng: 76.458 } } },
          ],
        },
      ],
    });
    expect(res.passed).toBe(true);
    expect(res.metrics.totalEstimatedCost).toBe(40);
    expect(res.metrics.spatioTemporalEfficiency).toBeGreaterThan(0.8);
    expect(res.metrics.constraintSatisfactionRate).toBe(1);
  });
});
