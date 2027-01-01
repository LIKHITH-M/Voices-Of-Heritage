/**
 * Automated verification suite for behaviour-grounded General vs Personalised evaluation.
 * Run: node tests/behaviorEvaluator.test.js
 */

const assert = require('assert');
const {
  normalizeMode,
  resolvePreTripPreferences,
  evaluateTrip,
  aggregateEvaluations,
  compareSamples,
  buildFairnessDiagnostics,
  buildTrends,
} = require('../src/engine/behaviorEvaluator');

function run(name, fn) {
  if (typeof global.test === 'function') {
    global.test(name, fn);
    return;
  }
  try {
    fn();
    console.log(`PASS  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err.message}`);
    process.exitCode = 1;
  }
}

// 1. Mode normalization (backward compatible with legacy baseline/research)
run('normalizeMode maps legacy and new modes consistently', () => {
  assert.strictEqual(normalizeMode('baseline'), 'general');
  assert.strictEqual(normalizeMode('general'), 'general');
  assert.strictEqual(normalizeMode('research'), 'personalized');
  assert.strictEqual(normalizeMode('personalized'), 'personalized');
  assert.strictEqual(normalizeMode('personalised'), 'personalized');
  assert.strictEqual(normalizeMode(undefined), 'general');
});

// 2. Actual Visit Verification: 'planned' entries MUST NOT count as visited
run('planned entries do not count as visited stops', () => {
  const trip = {
    tripId: 't-planned',
    userId: 'u1',
    destination: 'Hampi',
    generationMode: 'general',
    createdAt: '2026-10-01T00:00:00Z',
    originalItinerary: [{ day: 1, activities: [{ name: 'Virupaksha Temple' }, { name: 'Vittala Temple' }] }],
    itinerary: [{ day: 1, activities: [{ name: 'Virupaksha Temple' }, { name: 'Vittala Temple' }, { name: 'Hemakuta Hill', origin: 'user_added' }] }],
    actualVisits: [
      { placeName: 'Virupaksha Temple', visitStatus: 'planned' },
      { placeName: 'Hemakuta Hill', visitStatus: 'planned' },
    ],
  };
  const r = evaluateTrip(trip, [], []);
  assert.strictEqual(r.visitedTotalCount, 0);
  assert.strictEqual(r.visitedRecommendedCount, 0);
  assert.strictEqual(r.visitAdherenceRate, null);
  assert.strictEqual(r.hasVisitData, false);
  assert.strictEqual(r.addedCount, 1);
  assert.strictEqual(r.retainedCount, 2);
});

// 3. Non-circular Preference Alignment
run('resolvePreTripPreferences ignores snapshots created at or after trip', () => {
  const trip = {
    tripId: 't-circ',
    userId: 'u1',
    tripIndex: 2,
    createdAt: '2026-10-10T00:00:00Z',
    ptkgContextSnapshot: {},
  };
  const snapshots = [
    // Valid prior preference (consolidated BEFORE trip, tripIndex 1 < 2)
    { value: 'Dravidian', status: 'like', lastConsolidatedAt: '2026-10-01T00:00:00Z', mostRecentTripIndex: 1 },
    // Same-trip / later preference (MUST BE EXCLUDED!)
    { value: 'Mughal', status: 'like', lastConsolidatedAt: '2026-10-12T00:00:00Z', mostRecentTripIndex: 2 },
    // Timestamp older? Still excluded if tripIndex >= current tripIndex
    { value: 'Chola', status: 'like', lastConsolidatedAt: '2026-10-05T00:00:00Z', mostRecentTripIndex: 2 },
  ];
  const res = resolvePreTripPreferences(trip, snapshots);
  assert.strictEqual(res.source, 'prior_consolidated_snapshot');
  assert.deepStrictEqual(res.keywords, ['dravidian']);
});

run('resolvePreTripPreferences prefers frozen ptkgContextSnapshot over DB snapshots', () => {
  const trip = {
    tripId: 't-snap',
    createdAt: '2026-10-10T00:00:00Z',
    ptkgContextSnapshot: { topLikedPreferences: ['Vijayanagara', 'Low crowd'] },
  };
  const res = resolvePreTripPreferences(trip, [
    { value: 'Mughal', status: 'like', lastConsolidatedAt: '2026-09-01T00:00:00Z', mostRecentTripIndex: 0 },
  ]);
  assert.strictEqual(res.source, 'generation_snapshot');
  assert.deepStrictEqual(res.keywords, ['vijayanagara', 'low crowd']);
});

// 4. Full trip evaluation: replacements vs additions, external skips, user-added vs unplanned, dedupe
run('evaluateTrip separates retained/removed/replaced/added, external skips, and user-added vs unplanned visits', () => {
  const trip = {
    tripId: 't-full',
    userId: 'u1',
    destination: 'Hampi',
    generationMode: 'research',
    status: 'completed',
    createdAt: '2026-11-10T00:00:00Z',
    totalDays: 2,
    overallSatisfaction: 5,
    ptkgContextSnapshot: { topLikedPreferences: ['dravidian'] },
    originalItinerary: [
      {
        day: 1,
        activities: [
          { name: 'Virupaksha Temple', origin: 'ai_planned', heritage_note: 'Dravidian temple' },
          { name: 'Vittala Temple', origin: 'ai_planned' },
          { name: 'Matanga Hill', origin: 'ai_planned' },
          { name: 'Lotus Mahal', origin: 'ai_planned' },
        ],
      },
    ],
    itinerary: [
      {
        day: 1,
        activities: [
          { name: 'Virupaksha Temple', origin: 'ai_planned' },
          { name: 'Vittala Temple', origin: 'ai_planned' },
          { name: 'Tungabhadra Coracle Ride', origin: 'replaced' },
          { name: 'Hemakuta Sunset', origin: 'user_added' },
        ],
      },
    ],
    modificationHistory: [
      { action: 'replace', day: 1, originalName: 'Matanga Hill', newName: 'Tungabhadra Coracle Ride', reason: 'less walking' },
      { action: 'add', day: 1, newName: 'Hemakuta Sunset' },
    ],
    actualVisits: [
      { placeName: 'Virupaksha Temple', visitStatus: 'visited', rating: 5 },
      { placeName: 'Vittala Temple', visitStatus: 'visited', rating: 4 },
      { placeName: 'Lotus Mahal', visitStatus: 'skipped', reason: 'Heavy rain' },
      { placeName: 'Hemakuta Sunset', visitStatus: 'visited', rating: 5 },
      { placeName: 'Achyutaraya Temple', visitStatus: 'visited', rating: 5 },
    ],
  };
  // Duplicate site_feedback for Virupaksha Temple should deduplicate cleanly
  const experiences = [
    { eventType: 'site_feedback', payload: { siteName: 'Virupaksha Temple', satisfactionRating: 5, visitStatus: 'visited' } },
  ];

  const r = evaluateTrip(trip, experiences, []);
  assert.strictEqual(r.mode, 'personalized');
  assert.strictEqual(r.originalCount, 4);
  assert.strictEqual(r.retainedCount, 2);
  assert.strictEqual(r.replacedCount, 1);
  assert.strictEqual(r.removedCount, 1);
  assert.strictEqual(r.addedCount, 1); // Coracle Ride is a replacement, NOT double-counted as added
  assert.strictEqual(r.visitedTotalCount, 4); // Deduplicated!
  assert.strictEqual(r.visitedRecommendedCount, 2);
  assert.strictEqual(r.skippedCount, 1);
  assert.strictEqual(r.externalSkipCount, 1);
  assert.strictEqual(r.visitedUserAddedCount, 1); // Hemakuta Sunset
  assert.strictEqual(r.visitedUnplannedCount, 1); // Achyutaraya Temple
  assert.strictEqual(r.retentionRate, 0.5);
  assert.strictEqual(r.visitAdherenceRate, 0.5); // 2/4
  assert.strictEqual(r.adjustedVisitAdherenceRate, 0.667); // 2/(4-1) excluding heavy rain
  assert.strictEqual(r.visitedPreferenceMatchRate, 0.25); // 1/4 (Virupaksha matched 'dravidian' from original heritageNote)
  assert.strictEqual(r.avgSiteRating, 4.75);
  assert.strictEqual(r.overallSatisfaction, 5);
});

// 5. Statistical comparison & fairness diagnostics
run('compareSamples requires n>=2 per cohort and computes Welch t-test & Cohen d accurately', () => {
  const small = compareSamples([0.8], [0.5]);
  assert.strictEqual(small.sufficientSample, false);
  assert.strictEqual(small.tStat, null);

  const valid = compareSamples([0.9, 0.85, 0.88, 0.92], [0.4, 0.45, 0.42, 0.38]);
  assert.strictEqual(valid.sufficientSample, true);
  assert.strictEqual(valid.significantAt05, true);
  assert.ok(valid.cohensD > 2);
});

run('buildFairnessDiagnostics flags destination/duration imbalance and computes within-user paired delta', () => {
  const pers = [
    { userId: 'u1', mode: 'personalized', destination: 'Hampi', totalDays: 5, isColdStart: false, budget: 'mid', retentionRate: 0.9, visitAdherenceRate: 0.8, overallSatisfaction: 5 },
  ];
  const gen = [
    { userId: 'u1', mode: 'general', destination: 'Jaipur', totalDays: 2, isColdStart: true, budget: 'budget', retentionRate: 0.5, visitAdherenceRate: 0.4, overallSatisfaction: 3 },
  ];
  const f = buildFairnessDiagnostics(pers, gen);
  assert.strictEqual(f.destinationOverlapCount, 0);
  assert.strictEqual(f.pairedUserCount, 1);
  assert.strictEqual(f.pairedRetentionDelta, 0.4);
  assert.strictEqual(f.pairedAdherenceDelta, 0.4);
  assert.strictEqual(f.pairedSatisfactionDelta, 2);
  assert.ok(f.warnings.length >= 3); // small sample, duration diff, no destination overlap, cold-start diff
});

// 6. Empty & missing data safety (no fabricated defaults)
run('aggregateEvaluations and buildTrends handle empty arrays with null metrics', () => {
  const agg = aggregateEvaluations([]);
  assert.strictEqual(agg.count, 0);
  assert.strictEqual(agg.avgRetentionRate, null);
  assert.strictEqual(agg.avgVisitAdherenceRate, null);
  assert.strictEqual(agg.avgSatisfaction, null);
  assert.deepStrictEqual(buildTrends([]), []);
});

// 7. Three separate records (originalItinerary, finalItinerary, actualVisits) + non-QR verification sources
run('evaluateTrip uses finalItinerary snapshot and tracks user_confirmed, post_trip_review, and qr_scan separately', () => {
  const trip = {
    tripId: 't-3rec',
    userId: 'u2',
    destination: 'Hampi',
    generationMode: 'personalized',
    isFinalized: true,
    createdAt: '2026-12-01T00:00:00Z',
    originalItinerary: [{ day: 1, activities: [{ name: 'Virupaksha Temple' }, { name: 'Hemakuta Hill' }, { name: 'Vittala Temple' }] }],
    // Working itinerary drifted slightly after finalising; evaluation must prefer finalItinerary!
    itinerary: [{ day: 1, activities: [{ name: 'Virupaksha Temple' }] }],
    finalItinerary: [{ day: 1, activities: [{ name: 'Virupaksha Temple' }, { name: 'Hemakuta Hill' }, { name: 'Lotus Mahal', origin: 'user_added' }] }],
    actualVisits: [
      { placeName: 'Virupaksha Temple', visitStatus: 'visited', verificationSource: 'qr_scan', rating: 5 },
      { placeName: 'Hemakuta Hill', visitStatus: 'visited', verificationSource: 'user_confirmed', rating: 4 },
      { placeName: 'Lotus Mahal', visitStatus: 'visited', verificationSource: 'post_trip_review', rating: 5 },
    ],
  };
  const r = evaluateTrip(trip, [], []);
  assert.strictEqual(r.isFinalized, true);
  assert.strictEqual(r.usingFinalSnapshot, true);
  assert.strictEqual(r.retainedCount, 2);
  assert.strictEqual(r.addedCount, 1);
  assert.strictEqual(r.visitedRecommendedCount, 2);
  assert.strictEqual(r.visitedUserAddedCount, 1);
  assert.deepStrictEqual(r.verificationBreakdown, { qr_scan: 1, user_confirmed: 1, post_trip_review: 1 });
});
