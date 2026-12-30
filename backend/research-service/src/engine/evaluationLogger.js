/**
 * research-service/src/engine/evaluationLogger.js
 *
 * Behaviour-grounded Research Evaluation aggregator.
 * Compares General Planning vs. Personalised Planning using REAL SavedTrip,
 * TravelExperience (edits, visits, feedback, reflections), and PreferenceSnapshot data.
 *
 * Never returns fabricated or hardcoded metrics.
 */

const { v4: uuidv4 } = require('uuid');
const ExperimentLog = require('../models/experiment.model');
const SavedTrip = require('../models/trip.model');
const TravelExperience = require('../models/experience.model');
const PreferenceSnapshot = require('../models/preference.model');
const { calculateExperimentMetrics } = require('./metricsCalculator');
const {
  normalizeMode,
  evaluateTrip,
  aggregateEvaluations,
  compareSamples,
  buildFairnessDiagnostics,
  buildTrends,
} = require('./behaviorEvaluator');

/**
 * logExperiment(runData)
 * Records a generation event log (supplementary audit metadata).
 */
async function logExperiment(runData) {
  const runId = runData.runId || uuidv4();
  const metrics = runData.metrics || calculateExperimentMetrics(
    runData.itinerary,
    runData.ptkgContext,
    runData.verificationResult
  );

  const experiment = new ExperimentLog({
    runId,
    userId: runData.userId || 'anonymous',
    tripId: runData.tripId,
    destination: runData.destination || 'India Heritage',
    mode: normalizeMode(runData.mode),
    durationDays: runData.durationDays || 3,
    generationTimeMs: runData.generationTimeMs || 0,
    verificationScore: runData.verificationScore || 5,
    ptkgContextUsed: !!runData.ptkgContextUsed,
    ragChunksUsed: runData.ragChunksUsed || 0,
    metrics,
    rawPromptLength: runData.rawPromptLength,
    completionTokensEst: runData.completionTokensEst,
    userAgent: runData.userAgent,
  });

  return experiment.save();
}

/**
 * getComparativeMetrics(userId)
 * Compares General Planning vs. Personalised Planning using actual saved trips,
 * user customisations (original vs. modified itinerary), recorded visits,
 * skipped/unplanned stops, preference match of visited stops, and satisfaction.
 */
async function getComparativeMetrics(userId = null) {
  const tripFilter = userId ? { userId } : {};

  const [trips, experiences, preferences, legacyExperimentCount] = await Promise.all([
    SavedTrip.find(tripFilter).sort({ createdAt: -1 }).limit(200).lean(),
    TravelExperience.find(
      userId
        ? { userId, eventType: { $in: ['itinerary_modification', 'site_feedback', 'trip_reflection'] } }
        : { eventType: { $in: ['itinerary_modification', 'site_feedback', 'trip_reflection'] } }
    ).lean(),
    PreferenceSnapshot.find(
      userId ? { userId, status: 'like' } : { status: 'like' }
    ).select('userId dimension value status lastConsolidatedAt mostRecentTripIndex').lean(),
    ExperimentLog.countDocuments(userId ? { userId } : {}).catch(() => 0),
  ]);

  // Group experiences & liked preferences by trip / user for fast lookup
  const expByTrip = new Map();
  for (const exp of experiences) {
    if (!exp.tripId) continue;
    if (!expByTrip.has(exp.tripId)) expByTrip.set(exp.tripId, []);
    expByTrip.get(exp.tripId).push(exp);
  }

  const prefsByUser = new Map();
  for (const p of preferences) {
    if (!prefsByUser.has(p.userId)) prefsByUser.set(p.userId, []);
    prefsByUser.get(p.userId).push(p);
  }

  const evaluations = trips.map((trip) =>
    evaluateTrip(
      trip,
      expByTrip.get(trip.tripId) || [],
      prefsByUser.get(trip.userId) || []
    )
  );

  const generalEvals = evaluations.filter((e) => e.mode === 'general');
  const personalizedEvals = evaluations.filter((e) => e.mode === 'personalized');

  const general = aggregateEvaluations(generalEvals);
  const personalized = aggregateEvaluations(personalizedEvals);
  const statistics = {
    retention: compareSamples(personalizedEvals.map((e) => e.retentionRate), generalEvals.map((e) => e.retentionRate)),
    visitAdherence: compareSamples(personalizedEvals.map((e) => e.visitAdherenceRate), generalEvals.map((e) => e.visitAdherenceRate)),
    satisfaction: compareSamples(personalizedEvals.map((e) => e.overallSatisfaction), generalEvals.map((e) => e.overallSatisfaction)),
  };
  const fairness = buildFairnessDiagnostics(personalizedEvals, generalEvals);
  const trends = buildTrends(evaluations);

  let dataNote = null;
  if (evaluations.length === 0) {
    dataNote = 'No saved trips found yet. Generate and customise trips in General or Personalised Planning to collect real evaluation data.';
  } else if (general.tripsWithVisits + personalized.tripsWithVisits === 0) {
    dataNote = 'Trips have been recorded, and plan-vs-customisation metrics are live. Visit adherence and satisfaction will populate once users record confirmed visits and post-trip feedback.';
  }

  return {
    methodology: 'behavior_grounded_plan_vs_actual_non_circular',
    scope: userId ? 'user' : 'all',
    totalTrips: evaluations.length,
    tripsWithCustomizations: evaluations.filter((e) => e.hasCustomizations).length,
    tripsWithVisits: evaluations.filter((e) => e.hasVisitData).length,
    tripsWithFeedback: evaluations.filter((e) => e.hasFeedbackData).length,
    legacyExperimentCount,
    dataNote,
    general,
    personalized,
    statistics,
    fairness,
    trends,
    trips: evaluations.slice(0, 50),
  };
}

module.exports = {
  logExperiment,
  getComparativeMetrics,
};
