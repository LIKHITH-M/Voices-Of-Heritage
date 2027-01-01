const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computeSignedScore,
  computeWeight,
  computeAffinityAndConfidence,
  detectDrift,
  computePreferenceUpdates,
} = require('../src/depkg/engine/inferenceEngine');

test('computeSignedScore maps 1..5 ratings linearly to -1..+1', () => {
  assert.equal(computeSignedScore(5), 1);
  assert.equal(computeSignedScore(3), 0);
  assert.equal(computeSignedScore(1), -1);
});

test('computeWeight decays exponentially with half-life of 4 trips', () => {
  assert.equal(computeWeight(5, 5, 4), 1);
  assert.equal(computeWeight(1, 5, 4), 0.5);
});

test('computeAffinityAndConfidence classifies strong likes and avoids', () => {
  const likeObs = [1, 2, 3, 4].map((tripIndex) => ({
    signedScore: 1,
    tripIndex,
    episodeId: `e${tripIndex}`,
  }));
  const likeRes = computeAffinityAndConfidence(likeObs, 4);
  assert.equal(likeRes.status, 'like');
  assert.ok(likeRes.affinity > 0.25);
  assert.ok(likeRes.confidence >= 0.3);

  const avoidObs = [1, 2, 3, 4].map((tripIndex) => ({
    signedScore: -1,
    tripIndex,
    episodeId: `a${tripIndex}`,
  }));
  const avoidRes = computeAffinityAndConfidence(avoidObs, 4);
  assert.equal(avoidRes.status, 'avoid');
  assert.ok(avoidRes.affinity < -0.25);
});

test('detectDrift flags sign reversals between older and recent windows', () => {
  // Ensure older window also has decayed effectiveN >= driftMinN (2.0)
  const obs = [
    { signedScore: 1, tripIndex: 2 },
    { signedScore: 1, tripIndex: 3 },
    { signedScore: 1, tripIndex: 4 },
    { signedScore: 1, tripIndex: 4 },
    { signedScore: -1, tripIndex: 5 },
    { signedScore: -1, tripIndex: 6 },
    { signedScore: -1, tripIndex: 7 },
  ];
  const drift = detectDrift(obs, 7);
  assert.equal(drift.driftFlag, true);
  assert.ok(drift.olderAffinity > 0);
  assert.ok(drift.recentAffinity < 0);
});

test('computePreferenceUpdates aggregates observations across episodes', () => {
  const episodes = [1, 2, 3, 4].map((tripIndex) => ({
    id: `ep-${tripIndex}`,
    tripIndex,
    satisfactionRating: 5,
    siteAttributes: {
      archStyle: ['Dravidian'],
      dynasty: ['Vijayanagara'],
      siteCategory: 'temple',
    },
    activities: ['Sunrise Photography'],
  }));

  const updates = computePreferenceUpdates(episodes);
  const dravidian = updates.find((u) => u.dimension === 'arch_style' && u.value === 'Dravidian');
  assert.ok(dravidian);
  assert.equal(dravidian.status, 'like');
  assert.equal(dravidian.observationCount, 4);
});
