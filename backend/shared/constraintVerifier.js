/**
 * backend/shared/constraintVerifier.js
 *
 * Single Source of Truth for Spatio-Temporal & Itinerary Constraint Verification.
 * Shared by both ai-planner-service and research-service.
 *
 * Unified strict thresholds:
 *   - Max transit jump between consecutive stops: 50 km (failure)
 *   - Max daily total load (activity + transit):  12.0 h (failure)
 *   - Tight-schedule daily warning threshold:     10.0 h (warning)
 *
 * Checks performed:
 *   1. Schema validity (non-empty itinerary, each day has an activities array)
 *   2. Duplicate site detection across days (by siteId, name, and location name)
 *   3. Repetitive evening cultural activity detection across days
 *   4. Avoided preference conflicts (warning)
 *   5. Consecutive stop Haversine transit distance & travel time estimation
 *   6. Daily fatigue / total duration limits
 *   7. Optional budget ceiling adherence (warning)
 */

const DEFAULT_THRESHOLDS = {
  MAX_TRANSIT_DISTANCE_KM: 50,
  MAX_DAILY_HOURS: 12.0,
  WARNING_DAILY_HOURS: 10.0,
  AVG_ROAD_SPEED_KMH: 35.0,
  TRANSIT_BUFFER_HOURS: 10 / 60,
  WALK_THRESHOLD_KM: 0.5,
  WALK_DURATION_HOURS: 0.1,
  MISSING_COORD_TRANSIT_HOURS: 0.25,
  DEFAULT_ACTIVITY_HOURS: 1.5,
  FAILURE_PENALTY: 1.5,
  WARNING_PENALTY: 0.25,
};

function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return 0;
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Models heritage road transit (35 km/h urban/rural mix + 10 min buffer,
 * or 6 min walk for stops <= 0.5 km apart).
 */
function estimateTravelTimeHours(distanceKm) {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return 0;
  if (distanceKm <= DEFAULT_THRESHOLDS.WALK_THRESHOLD_KM) {
    return DEFAULT_THRESHOLDS.WALK_DURATION_HOURS;
  }
  const hours =
    distanceKm / DEFAULT_THRESHOLDS.AVG_ROAD_SPEED_KMH +
    DEFAULT_THRESHOLDS.TRANSIT_BUFFER_HOURS;
  return Math.round(hours * 100) / 100;
}

function checkSchema(itineraryData) {
  const failures = [];
  if (!itineraryData || typeof itineraryData !== 'object') {
    failures.push('CHECK1: Itinerary must be an object.');
    return failures;
  }
  if (!Array.isArray(itineraryData.itinerary) || itineraryData.itinerary.length === 0) {
    failures.push('CHECK1: Itinerary contains no daily plans.');
    return failures;
  }
  itineraryData.itinerary.forEach((dayPlan, idx) => {
    const dayNum = dayPlan?.day ?? idx + 1;
    if (!Array.isArray(dayPlan?.activities)) {
      failures.push(`CHECK1: Day ${dayNum} missing activities array.`);
    }
  });
  return failures;
}

function checkDuplicates(itineraryData) {
  const failures = [];
  const seenSites = new Map();
  const seenEvenings = new Set();

  for (const [idx, dayPlan] of (itineraryData?.itinerary || []).entries()) {
    const dayNum = dayPlan?.day ?? idx + 1;
    const activities = Array.isArray(dayPlan?.activities) ? dayPlan.activities : [];

    for (let i = 0; i < activities.length; i++) {
      const act = activities[i] || {};
      const nameKey = String(act.activity || act.name || '').trim().toLowerCase();
      const locKey = String(act.location?.name || '').trim().toLowerCase();
      const stableId = act.siteId ? `id:${String(act.siteId).toLowerCase()}` : '';
      const identityKeys = [
        stableId,
        nameKey ? `name:${nameKey}` : '',
        locKey ? `location:${locKey}` : '',
      ].filter(Boolean);

      const priorKey = identityKeys.find((key) => seenSites.has(key));
      if (priorKey) {
        failures.push(
          `DUPLICATE: "${act.activity || act.name || act.location?.name}" appears on Day ${dayNum} but was already scheduled on Day ${seenSites.get(priorKey)}.`
        );
      } else {
        identityKeys.forEach((key) => seenSites.set(key, dayNum));
      }

      const isEvening =
        i === activities.length - 1 ||
        (typeof act.time === 'string' && act.time.startsWith('17'));
      if (isEvening && nameKey) {
        if (seenEvenings.has(nameKey)) {
          failures.push(
            `REPETITIVE_EVENING: Day ${dayNum} repeats evening activity "${act.activity || act.name}". Each evening must be a distinct cultural experience.`
          );
        } else {
          seenEvenings.add(nameKey);
        }
      }
    }
  }

  return failures;
}

function checkFeasibilityAndBudget(itineraryData, options = {}) {
  const failures = [];
  const warnings = [];
  const days = itineraryData?.itinerary || [];

  const maxDailyHours = options.maxDailyHours ?? DEFAULT_THRESHOLDS.MAX_DAILY_HOURS;
  const warningDailyHours = options.warningDailyHours ?? DEFAULT_THRESHOLDS.WARNING_DAILY_HOURS;
  const maxTransitDistanceKm =
    options.maxTransitDistanceKm ?? DEFAULT_THRESHOLDS.MAX_TRANSIT_DISTANCE_KM;
  const budgetMax = options.budgetMax ?? Infinity;
  const avoidedPrefs = (options.avoidedPreferences || [])
    .map((p) => String(typeof p === 'object' && p !== null ? p.value : p || '').trim().toLowerCase())
    .filter(Boolean);

  let totalTripCost = 0;
  let totalActivityDuration = 0;
  let totalTravelDuration = 0;
  let totalViolations = 0;

  days.forEach((dayPlan, idx) => {
    const dayNum = dayPlan?.day ?? idx + 1;
    const activities = Array.isArray(dayPlan?.activities) ? dayPlan.activities : [];
    let dayActivityTime = 0;
    let dayTravelTime = 0;
    let dayCost = 0;
    let dayHasFailure = false;

    for (let i = 0; i < activities.length; i++) {
      const act = activities[i] || {};
      const duration =
        typeof act.duration === 'number'
          ? act.duration
          : parseFloat(act.duration) || DEFAULT_THRESHOLDS.DEFAULT_ACTIVITY_HOURS;
      dayActivityTime += duration;

      const costAmount =
        typeof act.cost === 'object' && act.cost !== null && Number.isFinite(Number(act.cost.amount))
          ? Number(act.cost.amount)
          : Number.isFinite(Number(act.cost))
          ? Number(act.cost)
          : 0;
      dayCost += costAmount;

      if (avoidedPrefs.length > 0) {
        const text = `${act.activity || ''} ${act.name || ''} ${act.heritage_note || ''}`.toLowerCase();
        for (const avoided of avoidedPrefs) {
          if (text.includes(avoided)) {
            warnings.push(
              `Day ${dayNum}: "${act.activity || act.name}" may conflict with avoided preference "${avoided}".`
            );
          }
        }
      }

      if (i < activities.length - 1) {
        const nextAct = activities[i + 1] || {};
        const c1 = act.location?.coordinates;
        const c2 = nextAct.location?.coordinates;
        const hasCoords = (c) => Number.isFinite(c?.lat) && Number.isFinite(c?.lng);

        if (hasCoords(c1) && hasCoords(c2)) {
          const distKm = haversineDistanceKm(c1.lat, c1.lng, c2.lat, c2.lng);
          const transitHours = estimateTravelTimeHours(distKm);
          dayTravelTime += transitHours;

          if (distKm > maxTransitDistanceKm) {
            failures.push(
              `EXCESSIVE_DISTANCE: Day ${dayNum} has ${Math.round(distKm)}km transit (~${Math.round(transitHours * 60)} min) between "${act.activity || act.name}" and "${nextAct.activity || nextAct.name}" (limit: ${maxTransitDistanceKm}km).`
            );
            dayHasFailure = true;
          }
        } else {
          dayTravelTime += DEFAULT_THRESHOLDS.MISSING_COORD_TRANSIT_HOURS;
        }
      }
    }

    const totalDayTime = dayActivityTime + dayTravelTime;
    totalActivityDuration += dayActivityTime;
    totalTravelDuration += dayTravelTime;
    totalTripCost += dayCost;

    if (totalDayTime > maxDailyHours) {
      failures.push(
        `CHECK4: Day ${dayNum} has ${totalDayTime.toFixed(1)}h total load (exceeds ${maxDailyHours}h limit).`
      );
      dayHasFailure = true;
    } else if (totalDayTime > warningDailyHours) {
      warnings.push(
        `CHECK4: Day ${dayNum} tightly scheduled (${totalDayTime.toFixed(1)}h total).`
      );
    }

    if (dayHasFailure) totalViolations++;
  });

  if (Number.isFinite(budgetMax) && totalTripCost > budgetMax) {
    warnings.push(
      `Estimated trip cost (₹${totalTripCost}) exceeds target budget (₹${budgetMax}) by ₹${totalTripCost - budgetMax}.`
    );
  }

  const totalTime = totalActivityDuration + totalTravelDuration;
  const spatioTemporalEfficiency =
    totalTime > 0 ? Math.round((totalActivityDuration / totalTime) * 100) / 100 : 1;
  const constraintSatisfactionRate =
    days.length > 0
      ? Math.max(0, Math.round(((days.length - totalViolations) / days.length) * 100) / 100)
      : 0;

  return {
    failures,
    warnings,
    metrics: {
      totalEstimatedCost: totalTripCost,
      totalActivityHours: Math.round(totalActivityDuration * 10) / 10,
      totalTravelHours: Math.round(totalTravelDuration * 10) / 10,
      spatioTemporalEfficiency,
      constraintSatisfactionRate,
    },
  };
}

/**
 * Verify an itinerary against all unified spatio-temporal, structural, budget, and preference constraints.
 */
function verifyConstraints(itineraryData, options = {}) {
  const schemaFailures = checkSchema(itineraryData);
  if (schemaFailures.length > 0 && (!Array.isArray(itineraryData?.itinerary) || itineraryData.itinerary.length === 0)) {
    return {
      passed: false,
      score: 0,
      failures: schemaFailures,
      warnings: [],
      metrics: {
        totalEstimatedCost: 0,
        totalActivityHours: 0,
        totalTravelHours: 0,
        spatioTemporalEfficiency: 0,
        constraintSatisfactionRate: 0,
      },
    };
  }

  const duplicateFailures = checkDuplicates(itineraryData);
  const { failures: feasibilityFailures, warnings, metrics } = checkFeasibilityAndBudget(
    itineraryData,
    options
  );

  const failures = [...schemaFailures, ...duplicateFailures, ...feasibilityFailures];
  const passed = failures.length === 0;
  const rawScore =
    5 -
    failures.length * DEFAULT_THRESHOLDS.FAILURE_PENALTY -
    warnings.length * DEFAULT_THRESHOLDS.WARNING_PENALTY;
  const score = Math.max(1, Math.min(5, Math.round(rawScore * 10) / 10));

  return { passed, score, failures, warnings, metrics };
}

/**
 * Adapter used by ai-planner-service: accepts a DEPKG contextPack object.
 */
function verifyItinerary(itineraryData, contextPack = {}) {
  const avoidedPreferences =
    contextPack?.travelerPreferences?.avoided ||
    contextPack?.avoidedPreferences ||
    [];
  const budgetMax =
    contextPack?.planningContext?.budgetMax ??
    contextPack?.budgetMax ??
    Infinity;
  return verifyConstraints(itineraryData, { avoidedPreferences, budgetMax });
}

module.exports = {
  DEFAULT_THRESHOLDS,
  haversineDistanceKm,
  estimateTravelTimeHours,
  verifyConstraints,
  verifyItinerary,
};
