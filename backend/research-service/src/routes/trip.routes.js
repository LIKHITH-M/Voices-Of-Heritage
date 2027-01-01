/**
 * research-service/src/routes/trip.routes.js
 *
 * REST endpoints for trip persistence.
 * Base path: /api/trips
 *
 * These endpoints replace localStorage('voh_saved_trips') in the frontend.
 */

const express = require('express');
const router = express.Router();
const tripController = require('../controllers/trip.controller');
const { requireSelfOrInternal } = require('../middleware/auth');

/**
 * POST /api/trips
 * Save a newly generated trip to MongoDB.
 * Called by TripPlannerPage.tsx after generation succeeds.
 */
router.post('/', requireSelfOrInternal('userId'), tripController.createTrip);

/**
 * GET /api/trips/:userId
 * Get all trips for a user (list view, no itinerary details).
 * Called by ProfilePage.tsx to show trip history.
 */
router.get('/:userId', requireSelfOrInternal('userId'), tripController.getUserTrips);

/**
 * GET /api/trips/:userId/:tripId
 * Get full trip with itinerary details.
 * Called when user clicks "View" on a saved trip.
 */
router.get('/:userId/:tripId', requireSelfOrInternal('userId'), tripController.getTrip);

/**
 * PUT /api/trips/:userId/:tripId
 * Update trip status, itinerary, modificationEvent, or satisfaction rating.
 */
router.put('/:userId/:tripId', requireSelfOrInternal('userId'), tripController.updateTrip);

/**
 * POST /api/trips/:userId/:tripId/finalize
 * Explicitly save the current itinerary as the final user-approved itinerary.
 */
router.post('/:userId/:tripId/finalize', requireSelfOrInternal('userId'), tripController.finalizeTrip);

/**
 * POST /api/trips/:userId/:tripId/visits
 * Record user-confirmed visits, skips, or unplanned additions (QR scan optional).
 */
router.post('/:userId/:tripId/visits', requireSelfOrInternal('userId'), tripController.recordActualVisits);

/**
 * DELETE /api/trips/:userId/:tripId
 * Delete a saved trip.
 */
router.delete('/:userId/:tripId', requireSelfOrInternal('userId'), tripController.deleteTrip);

module.exports = router;

