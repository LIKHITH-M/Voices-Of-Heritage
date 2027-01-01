/**
 * research-service/src/engine/constraintVerifier.js
 *
 * Thin wrapper re-exporting the shared constraint verifier so both
 * research-service and ai-planner-service enforce identical thresholds and rules.
 */

const {
  DEFAULT_THRESHOLDS,
  verifyConstraints,
  verifyItinerary,
  haversineDistanceKm,
  estimateTravelTimeHours,
} = require('../../../shared/constraintVerifier');

module.exports = {
  DEFAULT_THRESHOLDS,
  verifyConstraints,
  verifyItinerary,
  haversineDistanceKm,
  estimateTravelTimeHours,
};
