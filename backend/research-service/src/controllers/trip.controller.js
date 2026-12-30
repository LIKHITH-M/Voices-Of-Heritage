/**
 * research-service/src/controllers/trip.controller.js
 *
 * CRUD operations for persisted trips.
 *
 * Key responsibilities:
 * - Save newly generated trips (called by frontend after /api/ai/generate-heritage-itinerary)
 * - Load user trip history (replaces localStorage reads in ProfilePage)
 * - Update trip status (planned → ongoing → completed)
 * - Provide trip data for PTKG consolidation trigger
 */

const SavedTrip = require('../models/trip.model');
const TravelExperience = require('../models/experience.model');
const { extractObservationsFromExperience } = require('../engine/observationExtractor');
const { maybeRunConsolidation } = require('../engine/consolidationEngine');
const { v4: uuidv4 } = require('uuid');
const { normalizeMode } = require('../engine/behaviorEvaluator');

function parseNumericScore(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const m = raw.match(/(\d+(?:\.\d+)?)/);
    if (m) return Number(m[1]);
  }
  return undefined;
}

function normalizePlaceKey(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeItinerary(itinerary = [], defaultOrigin = 'ai_planned', originalNameSet = null) {
  return (Array.isArray(itinerary) ? itinerary : []).map((day, index) => {
    const activities = (Array.isArray(day.activities) ? day.activities : []).map(activity => {
      const amount = typeof activity.cost === 'object' && activity.cost !== null
        ? activity.cost.amount : activity.cost;
      const actName = activity.name || activity.activity || '';
      const inferredOrigin = originalNameSet && originalNameSet.has(normalizePlaceKey(actName))
        ? 'ai_planned'
        : defaultOrigin;
      return {
        time: activity.time,
        name: actName,
        location: activity.location ? {
          name: activity.location.name,
          address: activity.location.address,
          coordinates: activity.location.coordinates,
        } : Number.isFinite(activity.lat) && Number.isFinite(activity.lng) ? {
          name: actName,
          address: activity.address,
          coordinates: { lat: activity.lat, lng: activity.lng },
        } : undefined,
        duration: typeof activity.duration === 'number' ? `${activity.duration} hours` : activity.duration,
        cost: Number(amount) || 0,
        description: activity.description,
        type: activity.type,
        heritage_note: activity.heritage_note,
        siteId: activity.siteId,
        preferenceMatch: typeof activity.preferenceMatch === 'string' ? activity.preferenceMatch : undefined,
        origin: activity.origin || inferredOrigin,
      };
    });
    return {
      day: Number(day.day) || index + 1,
      date: day.date,
      title: day.title,
      heritage_summary: day.heritage_summary,
      activities,
      totalDayCost: activities.reduce((total, activity) => total + activity.cost, 0),
    };
  });
}
exports.normalizeItinerary = normalizeItinerary;

// ─── Create a new trip ────────────────────────────────────────────────────────

/**
 * POST /api/trips
 * Save a newly generated itinerary to MongoDB.
 *
 * Body: { userId, destination, startDate, endDate, travelers, budget, currency,
 *         travelStyle, pace, interests, dietary, includeHotels, includeTransport,
 *         itinerary[], summary, highlights, heritageTheme, totalEstimatedCost,
 *         costBreakdown, generationMode, llmModel, ptkgContextSnapshot, verificationScore }
 */
exports.createTrip = async (req, res, next) => {
  try {
    const {
      userId,
      destination,
      startDate,
      endDate,
      travelers,
      budget,
      currency,
      travelStyle,
      pace,
      interests,
      dietary,
      includeHotels,
      includeTransport,
      itinerary,
      summary,
      highlights,
      heritageTheme,
      localCuisineRecommendations,
      totalEstimatedCost,
      costBreakdown,
      generationMode,
      llmModel,
      ptkgContextSnapshot,
      verificationScore,
      generationDurationMs,
    } = req.body;

    if (!userId || !destination) {
      return res.status(400).json({ success: false, error: 'userId and destination are required' });
    }

    // Calculate sequential trip index for this user (needed for decay weighting)
    const existingTripCount = await SavedTrip.countDocuments({ userId });
    // Always preserve original AI-generated itinerary as immutable ai_planned stops
    const normalizedOriginal = normalizeItinerary(itinerary, 'ai_planned');
    const normalizedItinerary = normalizeItinerary(itinerary, 'ai_planned');

    // Calculate total days from itinerary or dates
    let totalDays = itinerary ? itinerary.length : 1;
    if (startDate && endDate) {
      const diff = Math.ceil((new Date(endDate) - new Date(startDate)) / 86400000);
      totalDays = Math.max(1, diff);
    }

    const trip = await SavedTrip.create({
      tripId: uuidv4(),
      userId,
      destination,
      startDate,
      endDate,
      totalDays,
      travelers,
      budget,
      currency: currency || 'INR',
      travelStyle,
      pace,
      interests: interests || [],
      dietary: dietary || [],
      includeHotels,
      includeTransport,
      originalItinerary: normalizedOriginal,
      itinerary: normalizedItinerary,
      finalItinerary: [],
      isFinalized: false,
      modificationHistory: [],
      actualVisits: [],
      summary,
      highlights: highlights || [],
      heritageTheme,
      localCuisineRecommendations: localCuisineRecommendations || [],
      totalEstimatedCost: Number(totalEstimatedCost?.amount ?? totalEstimatedCost) || 0,
      costBreakdown,
      generationMode: normalizeMode(generationMode),
      llmModel,
      ptkgContextSnapshot,
      verificationScore: parseNumericScore(verificationScore),
      generationDurationMs,
      tripIndex: existingTripCount + 1,
      status: 'planned',
    });

    return res.status(201).json({
      success: true,
      tripId: trip.tripId,
      message: 'Trip saved to backend',
    });
  } catch (err) {
    next(err);
  }
};

// ─── Get all trips for a user ─────────────────────────────────────────────────

/**
 * GET /api/trips/:userId
 * Returns paginated trip history for a user.
 * Sorted by most recent first.
 * Query params: limit (default 20), offset (default 0), status (optional filter)
 */
exports.getUserTrips = async (req, res, next) => {
  try {
    const { userId } = req.params;
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const offset = parseInt(req.query.offset) || 0;
    const status = req.query.status;

    const filter = { userId };
    if (status) filter.status = status;

    const [trips, total] = await Promise.all([
      SavedTrip.find(filter)
        .sort({ createdAt: -1 })
        .skip(offset)
        .limit(limit)
        .select('-itinerary')    // Exclude heavy itinerary array from list view
        .lean(),
      SavedTrip.countDocuments(filter),
    ]);

    return res.json({
      success: true,
      total,
      limit,
      offset,
      data: trips,
    });
  } catch (err) {
    next(err);
  }
};

// ─── Get a single trip ────────────────────────────────────────────────────────

/**
 * GET /api/trips/:userId/:tripId
 * Returns full trip including itinerary array.
 */
exports.getTrip = async (req, res, next) => {
  try {
    const { userId, tripId } = req.params;
    const trip = await SavedTrip.findOne({ userId, tripId }).lean();

    if (!trip) {
      return res.status(404).json({ success: false, error: 'Trip not found' });
    }

    return res.json({ success: true, data: trip });
  } catch (err) {
    next(err);
  }
};

// ─── Update trip ──────────────────────────────────────────────────────────────

/**
 * PUT /api/trips/:userId/:tripId
 * Update trip status or satisfaction rating.
 * Body: { status?, overallSatisfaction? }
 */
exports.updateTrip = async (req, res, next) => {
  try {
    const { userId, tripId } = req.params;
    const { status, overallSatisfaction, itinerary, modificationEvent, actualVisits } = req.body;

    // Note: originalItinerary is intentionally NEVER writable here
    const allowedFields = {};
    const pushOps = {};

    if (status) allowedFields.status = status;
    if (overallSatisfaction !== undefined) allowedFields.overallSatisfaction = overallSatisfaction;
    if (Array.isArray(itinerary)) {
      // Preserve 'ai_planned' origin on stops present in originalItinerary
      const existing = await SavedTrip.findOne({ userId, tripId }).select('originalItinerary').lean();
      const origSet = new Set();
      for (const d of existing?.originalItinerary || []) {
        for (const a of d.activities || []) origSet.add(normalizePlaceKey(a.name));
      }
      allowedFields.itinerary = normalizeItinerary(itinerary, 'user_added', origSet);
    }
    if (Array.isArray(actualVisits)) allowedFields.actualVisits = actualVisits;
    if (modificationEvent && typeof modificationEvent === 'object' && modificationEvent.action) {
      pushOps.modificationHistory = {
        action: modificationEvent.action,
        day: modificationEvent.day,
        originalName: modificationEvent.originalName,
        newName: modificationEvent.newName,
        reason: modificationEvent.reason,
        timestamp: new Date(),
      };
    }

    if (Object.keys(allowedFields).length === 0 && Object.keys(pushOps).length === 0) {
      return res.status(400).json({ success: false, error: 'No updatable fields provided' });
    }

    const updateQuery = {};
    if (Object.keys(allowedFields).length > 0) updateQuery.$set = allowedFields;
    if (Object.keys(pushOps).length > 0) updateQuery.$push = pushOps;

    const trip = await SavedTrip.findOneAndUpdate(
      { userId, tripId },
      updateQuery,
      { new: true, select: 'tripId status overallSatisfaction generationMode modificationHistory actualVisits updatedAt' }
    );

    if (!trip) {
      return res.status(404).json({ success: false, error: 'Trip not found' });
    }

    return res.json({ success: true, data: trip });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/trips/:userId/:tripId/finalize
 * Explicitly save the user's current itinerary as the final approved itinerary.
 * Never modifies originalItinerary or marks any destination as visited.
 */
exports.finalizeTrip = async (req, res, next) => {
  try {
    const { userId, tripId } = req.params;
    const { itinerary } = req.body || {};

    const existing = await SavedTrip.findOne({ userId, tripId }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Trip not found' });
    }

    const origSet = new Set();
    for (const d of existing.originalItinerary || []) {
      for (const a of d.activities || []) origSet.add(normalizePlaceKey(a.name));
    }

    const workingItinerary = Array.isArray(itinerary) && itinerary.length > 0
      ? normalizeItinerary(itinerary, 'user_added', origSet)
      : existing.itinerary || [];

    const finalizedAt = new Date();
    const updated = await SavedTrip.findOneAndUpdate(
      { userId, tripId },
      {
        $set: {
          itinerary: workingItinerary,
          finalItinerary: workingItinerary,
          isFinalized: true,
          finalizedAt,
        },
      },
      { new: true, select: 'tripId isFinalized finalizedAt finalItinerary itinerary updatedAt' }
    );

    return res.json({
      success: true,
      message: 'Itinerary finalised. No destinations were marked as visited.',
      data: updated,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/trips/:userId/:tripId/visits
 * Record explicitly confirmed visits, skips, or unplanned additions during/after the trip.
 * Does NOT require QR ticket scanning. QR scans are accepted as verificationSource='qr_scan'.
 */
exports.recordActualVisits = async (req, res, next) => {
  try {
    const { userId, tripId } = req.params;
    const incoming = Array.isArray(req.body?.visits)
      ? req.body.visits
      : req.body?.placeName
        ? [req.body]
        : [];

    if (incoming.length === 0) {
      return res.status(400).json({ success: false, error: 'At least one visit record with placeName is required' });
    }

    const trip = await SavedTrip.findOne({ userId, tripId }).lean();
    if (!trip) {
      return res.status(404).json({ success: false, error: 'Trip not found' });
    }

    const origSet = new Set();
    for (const d of trip.originalItinerary || []) {
      for (const a of d.activities || []) origSet.add(normalizePlaceKey(a.name));
    }
    const finalSource = (trip.finalItinerary && trip.finalItinerary.length > 0) ? trip.finalItinerary : (trip.itinerary || []);
    const finalSet = new Set();
    for (const d of finalSource) {
      for (const a of d.activities || []) finalSet.add(normalizePlaceKey(a.name));
    }

    const ALLOWED_STATUS = new Set(['visited', 'partially_visited', 'skipped', 'not_visited', 'cancelled', 'different_from_planned']);
    const ALLOWED_SOURCES = new Set(['user_confirmed', 'post_trip_review', 'qr_scan', 'unconfirmed']);

    const mergedVisits = Array.isArray(trip.actualVisits) ? [...trip.actualVisits] : [];
    const savedEvents = [];

    for (const raw of incoming) {
      const placeName = String(raw.placeName || '').trim();
      if (!placeName) continue;
      const key = normalizePlaceKey(placeName);
      const visitStatus = ALLOWED_STATUS.has(raw.visitStatus) ? raw.visitStatus : 'visited';
      const verificationSource = ALLOWED_SOURCES.has(raw.verificationSource) ? raw.verificationSource : 'user_confirmed';
      const origin = raw.origin
        || (origSet.has(key) ? 'ai_planned' : finalSet.has(key) ? 'user_added' : 'unplanned');

      const record = {
        placeName,
        siteId: raw.siteId || undefined,
        visitStatus,
        verificationSource,
        origin,
        reason: raw.reason ? String(raw.reason).trim() : undefined,
        rating: typeof raw.rating === 'number' && raw.rating >= 1 && raw.rating <= 5 ? raw.rating : undefined,
        visitedAt: raw.visitedAt ? new Date(raw.visitedAt) : new Date(),
      };

      const idx = mergedVisits.findIndex((v) => normalizePlaceKey(v.placeName) === key);
      if (idx >= 0) mergedVisits[idx] = { ...mergedVisits[idx], ...record };
      else mergedVisits.push(record);

      // Feed ONLY confirmed visits with ratings (not skipped/unconfirmed) into TravelExperience → PTKG
      if (['visited', 'partially_visited', 'different_from_planned'].includes(visitStatus) && record.rating) {
        try {
          const exp = await TravelExperience.create({
            userId,
            tripId,
            eventType: 'site_feedback',
            source: verificationSource === 'post_trip_review' ? 'reflection' : 'manual_feedback',
            payload: {
              siteId: record.siteId || key.replace(/\s+/g, '_'),
              siteName: record.placeName,
              satisfactionRating: record.rating,
              visitStatus: record.visitStatus,
              verificationSource: record.verificationSource,
              origin: record.origin,
              notes: record.reason,
            },
          });
          savedEvents.push(exp._id);
          extractObservationsFromExperience(exp._id)
            .then(() => maybeRunConsolidation(userId))
            .catch(() => {});
        } catch {}
      }
    }

    const updated = await SavedTrip.findOneAndUpdate(
      { userId, tripId },
      { $set: { actualVisits: mergedVisits } },
      { new: true, select: 'tripId actualVisits updatedAt' }
    );

    return res.json({
      success: true,
      message: `Saved ${incoming.length} visit confirmation(s).`,
      data: updated,
      feedbackEventsCreated: savedEvents.length,
    });
  } catch (err) {
    next(err);
  }
};

// ─── Delete trip ──────────────────────────────────────────────────────────────

/**
 * DELETE /api/trips/:userId/:tripId
 */
exports.deleteTrip = async (req, res, next) => {
  try {
    const { userId, tripId } = req.params;
    const result = await SavedTrip.deleteOne({ userId, tripId });

    if (result.deletedCount === 0) {
      return res.status(404).json({ success: false, error: 'Trip not found' });
    }

    return res.json({ success: true, message: 'Trip deleted' });
  } catch (err) {
    next(err);
  }
};

