/**
 * ai-planner-service/src/depkg/engine/verifier.js
 *
 * Thin wrapper re-exporting the shared constraint verifier so both
 * ai-planner-service and research-service enforce identical thresholds and rules.
 */

const {
  DEFAULT_THRESHOLDS,
  verifyItinerary,
  verifyConstraints,
  haversineDistanceKm,
  estimateTravelTimeHours,
} = require('../../../../shared/constraintVerifier');

module.exports = {
  DEFAULT_THRESHOLDS,
  verifyItinerary,
  verifyConstraints,
  haversineDistanceKm,
  estimateTravelTimeHours,
};
