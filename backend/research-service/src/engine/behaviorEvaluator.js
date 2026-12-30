/**
 * research-service/src/engine/behaviorEvaluator.js
 *
 * Evaluates generated itineraries against ACTUAL user behaviour:
 *   Original AI-generated itinerary
 *     → User customisations (retained, removed, replaced, added, reordered)
 *     → Actual travel outcomes (confirmed visited, skipped, user-added visited, unplanned visited)
 *     → Non-circular pre-trip preference match & post-trip satisfaction
 *
 * Methodology safeguards:
 *   1. Modifications are NOT automatically treated as failures (reasons are preserved).
 *   2. Preference alignment ONLY uses historical preferences known BEFORE the trip was generated
 *      (never preferences learned from the same trip or later trips).
 *   3. External skips (rain, closure, illness, transport) are separated from preference skips
 *      via adjustedVisitAdherenceRate.
 *   4. Cohort fairness diagnostics & Welch's t-test / Cohen's d / within-user paired comparisons
 *      expose confounding factors (destination, duration, budget, cold-start users).
 */

const EXTERNAL_REASON_RE = /rain|weather|storm|flood|heat|closed|closure|holiday|emergency|sick|ill|delay|strike|transport|traffic|breakdown|tired|fatigue|family/i;
const UNCONFIRMED_STATUSES = new Set(['planned', 'skipped', 'not_visited', 'cancelled', 'could_not_visit']);
const CONFIRMED_VISIT_STATUSES = new Set(['visited', 'partially_visited', 'different_from_planned']);
const SKIPPED_STATUSES = new Set(['skipped', 'not_visited', 'cancelled', 'could_not_visit']);

function normalizeMode(mode) {
  const m = String(mode || '').trim().toLowerCase();
  if (m === 'baseline' || m === 'general') return 'general';
  if (m === 'research' || m === 'personalized' || m === 'personalised') return 'personalized';
  return 'general';
}

function normalizePlaceName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractStops(itinerary = []) {
  const stops = [];
  const seen = new Set();
  for (const day of Array.isArray(itinerary) ? itinerary : []) {
    for (const act of Array.isArray(day.activities) ? day.activities : []) {
      const rawName = act.name || act.activity || act.location?.name || '';
      const norm = normalizePlaceName(rawName);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      stops.push({
        name: rawName,
        norm,
        day: day.day || null,
        siteId: act.siteId || null,
        origin: act.origin || 'ai_planned',
        heritageNote: act.heritage_note || act.description || '',
      });
    }
  }
  return stops;
}

function namesMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 5 && b.length >= 5) {
    return a.includes(b) || b.includes(a);
  }
  return false;
}

function findMatchingStop(targetNorm, stopList) {
  return stopList.find((s) => namesMatch(targetNorm, s.norm)) || null;
}

function round(val, decimals = 3) {
  if (val === null || val === undefined || Number.isNaN(val) || !Number.isFinite(val)) return null;
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function meanOf(items) {
  const nums = items.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (nums.length === 0) return null;
  return round(nums.reduce((a, b) => a + b, 0) / nums.length, 3);
}

function stdDevOf(items) {
  const nums = items.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (nums.length < 2) return null;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((acc, x) => acc + Math.pow(x - mean, 2), 0) / (nums.length - 1);
  return round(Math.sqrt(variance), 3);
}

function ci95HalfWidth(items) {
  const nums = items.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (nums.length < 2) return null;
  const sd = stdDevOf(nums);
  if (sd === null) return null;
  // Critical t-value approximation at alpha=0.05 (two-tailed)
  const n = nums.length;
  const tCrit = n <= 2 ? 12.706 : n <= 3 ? 4.303 : n <= 5 ? 2.776 : n <= 10 ? 2.262 : n <= 20 ? 2.093 : 1.96;
  return round(tCrit * (sd / Math.sqrt(n)), 3);
}

/**
 * Resolve ONLY historical preferences known BEFORE this trip was generated.
 * Prevents circular evaluation (never uses preferences learned from the same trip).
 */
function resolvePreTripPreferences(trip, allUserSnapshots = []) {
  // 1. Prefer the exact frozen snapshot captured at generation time
  const snapLikes = trip.ptkgContextSnapshot?.topLikedPreferences;
  if (Array.isArray(snapLikes) && snapLikes.length > 0) {
    return {
      keywords: snapLikes.map((s) => String(s).toLowerCase().trim()).filter((s) => s.length >= 3),
      source: 'generation_snapshot',
    };
  }

  // 2. Otherwise fall back strictly to PreferenceSnapshots consolidated strictly BEFORE trip.createdAt
  //    AND referencing an earlier tripIndex when both are present.
  const tripCreatedMs = trip.createdAt ? new Date(trip.createdAt).getTime() : NaN;
  const tripIdx = typeof trip.tripIndex === 'number' ? trip.tripIndex : null;

  if (!Number.isNaN(tripCreatedMs) && Array.isArray(allUserSnapshots) && allUserSnapshots.length > 0) {
    const eligible = allUserSnapshots.filter((p) => {
      if (p.status !== 'like') return false;
      const snapMs = p.lastConsolidatedAt ? new Date(p.lastConsolidatedAt).getTime() : NaN;
      if (Number.isNaN(snapMs) || snapMs >= tripCreatedMs) return false;
      if (tripIdx !== null && typeof p.mostRecentTripIndex === 'number' && p.mostRecentTripIndex >= tripIdx) {
        return false;
      }
      return true;
    });
    if (eligible.length > 0) {
      return {
        keywords: eligible.map((p) => String(p.value || '').toLowerCase().trim()).filter((s) => s.length >= 3),
        source: 'prior_consolidated_snapshot',
      };
    }
  }

  return { keywords: [], source: 'none_available' };
}

/**
 * evaluateTrip(trip, experiences, allUserSnapshots)
 */
function evaluateTrip(trip, experiences = [], allUserSnapshots = []) {
  const mode = normalizeMode(trip.generationMode);
  const originalStops = extractStops(
    trip.originalItinerary && trip.originalItinerary.length > 0
      ? trip.originalItinerary
      : trip.itinerary
  );
  const hasFinalSnapshot = Array.isArray(trip.finalItinerary) && trip.finalItinerary.length > 0;
  const finalStops = extractStops(
    hasFinalSnapshot ? trip.finalItinerary : (trip.itinerary || [])
  );
  const modHistory = Array.isArray(trip.modificationHistory) ? trip.modificationHistory : [];
  const modEvents = experiences.filter((e) => e.eventType === 'itinerary_modification');
  const feedbackEvents = experiences.filter((e) => e.eventType === 'site_feedback');
  const reflectionEvents = experiences.filter((e) => e.eventType === 'trip_reflection');

  // ── 1. Plan vs. Customised Plan ────────────────────────────────────────────
  const retainedStops = [];
  const removedStops = [];
  const replacedStops = [];

  const replacedOriginals = new Set();
  const replacementTargets = new Set();
  for (const m of modHistory) {
    if ((m.action === 'replace' || m.action === 'edit') && m.originalName && m.newName) {
      const o = normalizePlaceName(m.originalName);
      const n = normalizePlaceName(m.newName);
      if (o && n && o !== n) {
        replacedOriginals.add(o);
        replacementTargets.add(n);
      }
    }
  }
  for (const ev of modEvents) {
    const p = ev.payload || {};
    const orig = p.originalRecommendation || p.monumentName;
    const sel = p.selectedChoice || p.newName;
    if ((p.action === 'edit_activity' || p.action === 'replace_activity') && orig && sel) {
      const o = normalizePlaceName(orig);
      const n = normalizePlaceName(sel);
      if (o && n && o !== n) {
        replacedOriginals.add(o);
        replacementTargets.add(n);
      }
    }
  }

  for (const stop of originalStops) {
    if (findMatchingStop(stop.norm, finalStops)) {
      retainedStops.push(stop);
    } else if (Array.from(replacedOriginals).some((r) => namesMatch(r, stop.norm))) {
      replacedStops.push(stop);
    } else {
      removedStops.push(stop);
    }
  }

  const addedStops = finalStops.filter(
    (stop) =>
      !findMatchingStop(stop.norm, originalStops) &&
      stop.origin !== 'replaced' &&
      !Array.from(replacementTargets).some((t) => namesMatch(t, stop.norm))
  );

  const reorderedCount =
    modHistory.filter((m) => m.action === 'reorder').length +
    modEvents.filter((e) => e.payload?.action === 'reorder_day' || e.payload?.action === 'reorder_activity').length;

  const modificationCount = Math.max(modHistory.length, modEvents.length);
  const modificationReasons = [
    ...modHistory.map((m) => m.reason).filter(Boolean),
    ...modEvents.map((e) => e.payload?.reason).filter(Boolean),
  ];

  // ── 2. Plan vs. Actually Visited (deduplicated, strictly confirmed only) ───
  const visitEntries = [];
  const upsertVisit = (entry) => {
    if (!entry.norm) return;
    // Ignore 'planned' entries — never count planning as visiting!
    if (entry.status === 'planned') return;
    const existing = visitEntries.find((v) => namesMatch(v.norm, entry.norm));
    if (existing) {
      if (existing.rating === null && entry.rating !== null) existing.rating = entry.rating;
      if (!existing.reason && entry.reason) existing.reason = entry.reason;
      if (!UNCONFIRMED_STATUSES.has(entry.status) && UNCONFIRMED_STATUSES.has(existing.status)) {
        existing.status = entry.status;
      }
    } else {
      visitEntries.push(entry);
    }
  };

  for (const v of Array.isArray(trip.actualVisits) ? trip.actualVisits : []) {
    upsertVisit({
      name: v.placeName,
      norm: normalizePlaceName(v.placeName),
      status: v.visitStatus || 'visited',
      verificationSource: v.verificationSource || 'user_confirmed',
      reason: v.reason || '',
      rating: typeof v.rating === 'number' ? v.rating : null,
      origin: v.origin || null,
    });
  }

  for (const fb of feedbackEvents) {
    const p = fb.payload || {};
    const name = p.siteName || '';
    upsertVisit({
      name,
      norm: normalizePlaceName(name),
      status: p.visitStatus || 'visited',
      verificationSource: p.verificationSource || 'post_trip_review',
      reason: p.skippedReason || p.notes || '',
      rating: typeof p.satisfactionRating === 'number' ? p.satisfactionRating : null,
      origin: null,
    });
  }

  const visitedEntries = visitEntries.filter((v) => CONFIRMED_VISIT_STATUSES.has(v.status));
  const skippedEntries = visitEntries.filter((v) => SKIPPED_STATUSES.has(v.status));

  const visitedRecommended = originalStops.filter((stop) =>
    visitedEntries.some((v) => namesMatch(v.norm, stop.norm))
  );
  const skippedRecommended = originalStops.filter((stop) =>
    skippedEntries.some((v) => namesMatch(v.norm, stop.norm))
  );
  const visitedUserAdded = visitedEntries.filter(
    (v) => !findMatchingStop(v.norm, originalStops) && findMatchingStop(v.norm, finalStops)
  );
  const visitedUnplanned = visitedEntries.filter(
    (v) => !findMatchingStop(v.norm, originalStops) && !findMatchingStop(v.norm, finalStops)
  );

  const externalSkipCount = skippedRecommended.filter((stop) => {
    const match = skippedEntries.find((v) => namesMatch(v.norm, stop.norm));
    return EXTERNAL_REASON_RE.test(match?.reason || '');
  }).length;

  // ── 3. Non-Circular Preference Match (STRICTLY pre-trip preferences) ───────
  const preTrip = resolvePreTripPreferences(trip, allUserSnapshots);
  let visitedPreferenceMatchRate = null;
  if (visitedEntries.length > 0 && preTrip.keywords.length > 0) {
    let matched = 0;
    for (const v of visitedEntries) {
      const origMeta = findMatchingStop(v.norm, originalStops);
      const finalMeta = findMatchingStop(v.norm, finalStops);
      const haystack = `${v.name} ${origMeta?.heritageNote || ''} ${finalMeta?.heritageNote || ''} ${v.reason || ''}`.toLowerCase();
      if (preTrip.keywords.some((kw) => haystack.includes(kw))) {
        matched++;
      }
    }
    visitedPreferenceMatchRate = round(matched / visitedEntries.length, 3);
  }

  // ── 4. Real Post-Trip Ratings & Satisfaction ───────────────────────────────
  const ratings = visitEntries
    .map((v) => v.rating)
    .filter((r) => typeof r === 'number' && r >= 1 && r <= 5);
  const avgSiteRating = ratings.length > 0 ? meanOf(ratings) : null;

  const latestReflection = reflectionEvents.length > 0
    ? reflectionEvents[reflectionEvents.length - 1]
    : null;
  const overallSatisfaction =
    typeof trip.overallSatisfaction === 'number'
      ? trip.overallSatisfaction
      : typeof latestReflection?.payload?.overallSatisfaction === 'number'
        ? latestReflection.payload.overallSatisfaction
        : null;

  // ── 5. Ratios ──────────────────────────────────────────────────────────────
  const originalCount = originalStops.length;
  const retentionRate = originalCount > 0 ? round(retainedStops.length / originalCount, 3) : null;
  const removedOrReplacedCount = removedStops.length + replacedStops.length;
  const removedOrReplacedRate = originalCount > 0 ? round(removedOrReplacedCount / originalCount, 3) : null;

  const hasVisitOutcomes = visitedEntries.length > 0 || skippedEntries.length > 0;
  const visitAdherenceRate = hasVisitOutcomes && originalCount > 0
    ? round(visitedRecommended.length / originalCount, 3)
    : null;

  const adjustedDenom = originalCount - externalSkipCount;
  const adjustedVisitAdherenceRate = hasVisitOutcomes && adjustedDenom > 0
    ? round(visitedRecommended.length / adjustedDenom, 3)
    : null;

  const verificationBreakdown = {};
  for (const v of visitedEntries) {
    const src = v.verificationSource || 'user_confirmed';
    verificationBreakdown[src] = (verificationBreakdown[src] || 0) + 1;
  }

  return {
    tripId: trip.tripId,
    userId: trip.userId,
    destination: trip.destination,
    budget: trip.budget || 'unknown',
    mode,
    rawMode: trip.generationMode || mode,
    status: trip.status || 'planned',
    isFinalized: Boolean(trip.isFinalized || hasFinalSnapshot),
    usingFinalSnapshot: hasFinalSnapshot,
    verificationBreakdown,
    createdAt: trip.createdAt,
    totalDays: trip.totalDays || (trip.itinerary || []).length || 0,
    isColdStart: Boolean(trip.ptkgContextSnapshot?.isColdStart),
    preferenceSource: preTrip.source,

    originalCount,
    finalCount: finalStops.length,
    retainedCount: retainedStops.length,
    removedCount: removedStops.length,
    replacedCount: replacedStops.length,
    addedCount: addedStops.length,
    reorderedCount,
    modificationCount,
    modificationReasons: modificationReasons.slice(0, 5),

    visitedTotalCount: visitedEntries.length,
    visitedRecommendedCount: visitedRecommended.length,
    visitedUserAddedCount: visitedUserAdded.length,
    visitedUnplannedCount: visitedUnplanned.length,
    unplannedVisitedCount: visitedUserAdded.length + visitedUnplanned.length,
    skippedCount: skippedRecommended.length,
    externalSkipCount,

    retentionRate,
    removedOrReplacedRate,
    visitAdherenceRate,
    adjustedVisitAdherenceRate,
    visitedPreferenceMatchRate,

    avgSiteRating,
    overallSatisfaction,

    hasCustomizations: modificationCount > 0 || addedStops.length > 0 || removedOrReplacedCount > 0,
    hasVisitData: hasVisitOutcomes,
    hasFeedbackData: overallSatisfaction !== null || avgSiteRating !== null,
  };
}

function aggregateEvaluations(evals) {
  const retentionVals = evals.map((e) => e.retentionRate).filter((v) => typeof v === 'number');
  const adherenceVals = evals.map((e) => e.visitAdherenceRate).filter((v) => typeof v === 'number');
  const satVals = evals.map((e) => e.overallSatisfaction).filter((v) => typeof v === 'number');

  return {
    count: evals.length,
    tripsWithCustomizations: evals.filter((e) => e.hasCustomizations).length,
    tripsWithVisits: evals.filter((e) => e.hasVisitData).length,
    tripsWithFeedback: evals.filter((e) => e.hasFeedbackData).length,
    avgDurationDays: meanOf(evals.map((e) => e.totalDays)),
    coldStartRate: evals.length > 0 ? round(evals.filter((e) => e.isColdStart).length / evals.length, 3) : null,

    avgRetentionRate: meanOf(retentionVals),
    retentionStdDev: stdDevOf(retentionVals),
    retentionCI95: ci95HalfWidth(retentionVals),

    avgRemovedOrReplacedRate: meanOf(evals.map((e) => e.removedOrReplacedRate)),
    avgAddedCount: meanOf(evals.map((e) => e.addedCount)),
    avgReorderedCount: meanOf(evals.map((e) => e.reorderedCount)),
    avgModificationCount: meanOf(evals.map((e) => e.modificationCount)),

    avgVisitAdherenceRate: meanOf(adherenceVals),
    adherenceStdDev: stdDevOf(adherenceVals),
    adherenceCI95: ci95HalfWidth(adherenceVals),
    avgAdjustedVisitAdherenceRate: meanOf(evals.map((e) => e.adjustedVisitAdherenceRate)),

    avgVisitedUserAddedCount: meanOf(evals.map((e) => e.visitedUserAddedCount)),
    avgUnplannedVisitedCount: meanOf(evals.map((e) => e.unplannedVisitedCount)),
    avgVisitedPreferenceMatchRate: meanOf(evals.map((e) => e.visitedPreferenceMatchRate)),

    avgSiteRating: meanOf(evals.map((e) => e.avgSiteRating)),
    avgSatisfaction: meanOf(satVals),
    satisfactionStdDev: stdDevOf(satVals),
    satisfactionCI95: ci95HalfWidth(satVals),
  };
}

/**
 * Welch's t-statistic & Cohen's d effect size for two independent samples.
 * Returns null stats when either sample has < 2 values (never fabricates significance).
 */
function compareSamples(persValsRaw, genValsRaw) {
  const a = persValsRaw.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const b = genValsRaw.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (a.length < 2 || b.length < 2) {
    return { sufficientSample: false, nPersonalized: a.length, nGeneral: b.length, tStat: null, df: null, cohensD: null, significantAt05: null };
  }
  const mA = a.reduce((s, x) => s + x, 0) / a.length;
  const mB = b.reduce((s, x) => s + x, 0) / b.length;
  const vA = a.reduce((s, x) => s + Math.pow(x - mA, 2), 0) / (a.length - 1);
  const vB = b.reduce((s, x) => s + Math.pow(x - mB, 2), 0) / (b.length - 1);

  const se2 = vA / a.length + vB / b.length;
  const pooledSd = Math.sqrt(((a.length - 1) * vA + (b.length - 1) * vB) / (a.length + b.length - 2));
  const cohensD = pooledSd > 0 ? round((mA - mB) / pooledSd, 2) : 0;

  if (se2 === 0) {
    return { sufficientSample: true, nPersonalized: a.length, nGeneral: b.length, tStat: 0, df: a.length + b.length - 2, cohensD, significantAt05: false };
  }
  const tStat = (mA - mB) / Math.sqrt(se2);
  const num = Math.pow(se2, 2);
  const den = Math.pow(vA / a.length, 2) / (a.length - 1) + Math.pow(vB / b.length, 2) / (b.length - 1);
  const df = den > 0 ? Math.max(1, Math.floor(num / den)) : a.length + b.length - 2;

  const tCrit = df <= 2 ? 4.303 : df <= 5 ? 2.571 : df <= 10 ? 2.228 : df <= 20 ? 2.086 : df <= 30 ? 2.042 : 1.96;
  return {
    sufficientSample: true,
    nPersonalized: a.length,
    nGeneral: b.length,
    tStat: round(tStat, 2),
    df,
    cohensD,
    significantAt05: Math.abs(tStat) >= tCrit,
  };
}

/**
 * Fairness / confounding diagnostics across General vs. Personalised cohorts.
 */
function buildFairnessDiagnostics(persEvals, genEvals) {
  const countBy = (arr, fn) => {
    const out = {};
    for (const item of arr) {
      const k = fn(item);
      out[k] = (out[k] || 0) + 1;
    }
    return out;
  };

  const persDests = countBy(persEvals, (e) => normalizePlaceName(e.destination) || 'unknown');
  const genDests = countBy(genEvals, (e) => normalizePlaceName(e.destination) || 'unknown');
  const allDests = new Set([...Object.keys(persDests), ...Object.keys(genDests)]);
  const overlappingDestinations = Array.from(allDests).filter((d) => persDests[d] && genDests[d]);

  const persAvgDays = meanOf(persEvals.map((e) => e.totalDays));
  const genAvgDays = meanOf(genEvals.map((e) => e.totalDays));
  const persColdRate = persEvals.length > 0 ? persEvals.filter((e) => e.isColdStart).length / persEvals.length : null;
  const genColdRate = genEvals.length > 0 ? genEvals.filter((e) => e.isColdStart).length / genEvals.length : null;

  const warnings = [];
  if (persEvals.length < 5 || genEvals.length < 5) {
    warnings.push(`Small sample size (Personalised n=${persEvals.length}, General n=${genEvals.length}) — treat comparisons as preliminary.`);
  }
  if (persAvgDays !== null && genAvgDays !== null && Math.abs(persAvgDays - genAvgDays) > 1.5) {
    warnings.push(`Trip duration differs noticeably between cohorts (${persAvgDays}d Personalised vs ${genAvgDays}d General).`);
  }
  if (persEvals.length > 0 && genEvals.length > 0 && overlappingDestinations.length === 0) {
    warnings.push('General and Personalised trips cover completely different destinations — destination difficulty may bias results.');
  }
  if (persColdRate !== null && genColdRate !== null && Math.abs(persColdRate - genColdRate) > 0.25) {
    warnings.push(`Cold-start user ratio differs across cohorts (${Math.round(persColdRate * 100)}% vs ${Math.round(genColdRate * 100)}%).`);
  }

  // Within-user paired comparison (controls for user-level bias)
  const byUser = new Map();
  for (const e of [...persEvals, ...genEvals]) {
    if (!byUser.has(e.userId)) byUser.set(e.userId, { general: [], personalized: [] });
    byUser.get(e.userId)[e.mode].push(e);
  }
  const pairedUsers = [];
  for (const [uid, groups] of byUser.entries()) {
    if (groups.general.length > 0 && groups.personalized.length > 0) {
      pairedUsers.push({
        userId: uid,
        persRetention: meanOf(groups.personalized.map((x) => x.retentionRate)),
        genRetention: meanOf(groups.general.map((x) => x.retentionRate)),
        persAdherence: meanOf(groups.personalized.map((x) => x.visitAdherenceRate)),
        genAdherence: meanOf(groups.general.map((x) => x.visitAdherenceRate)),
        persSatisfaction: meanOf(groups.personalized.map((x) => x.overallSatisfaction)),
        genSatisfaction: meanOf(groups.general.map((x) => x.overallSatisfaction)),
      });
    }
  }

  return {
    destinationOverlapCount: overlappingDestinations.length,
    overlappingDestinations,
    personalizedBudgets: countBy(persEvals, (e) => e.budget || 'unknown'),
    generalBudgets: countBy(genEvals, (e) => e.budget || 'unknown'),
    personalizedAvgDays: persAvgDays,
    generalAvgDays: genAvgDays,
    warnings,
    pairedUserCount: pairedUsers.length,
    pairedRetentionDelta: pairedUsers.length > 0
      ? meanOf(pairedUsers.filter((u) => u.persRetention !== null && u.genRetention !== null).map((u) => u.persRetention - u.genRetention))
      : null,
    pairedAdherenceDelta: pairedUsers.length > 0
      ? meanOf(pairedUsers.filter((u) => u.persAdherence !== null && u.genAdherence !== null).map((u) => u.persAdherence - u.genAdherence))
      : null,
    pairedSatisfactionDelta: pairedUsers.length > 0
      ? meanOf(pairedUsers.filter((u) => u.persSatisfaction !== null && u.genSatisfaction !== null).map((u) => u.persSatisfaction - u.genSatisfaction))
      : null,
  };
}

function buildTrends(evals) {
  const buckets = new Map();
  for (const e of evals) {
    const d = e.createdAt ? new Date(e.createdAt) : null;
    if (!d || Number.isNaN(d.getTime())) continue;
    const period = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (!buckets.has(period)) {
      buckets.set(period, { period, general: [], personalized: [] });
    }
    buckets.get(period)[e.mode].push(e);
  }

  return Array.from(buckets.values())
    .sort((a, b) => a.period.localeCompare(b.period))
    .map((b) => ({
      period: b.period,
      generalCount: b.general.length,
      personalizedCount: b.personalized.length,
      generalRetention: meanOf(b.general.map((x) => x.retentionRate)),
      personalizedRetention: meanOf(b.personalized.map((x) => x.retentionRate)),
      generalAdherence: meanOf(b.general.map((x) => x.visitAdherenceRate)),
      personalizedAdherence: meanOf(b.personalized.map((x) => x.visitAdherenceRate)),
      generalSatisfaction: meanOf(b.general.map((x) => x.overallSatisfaction)),
      personalizedSatisfaction: meanOf(b.personalized.map((x) => x.overallSatisfaction)),
    }));
}

module.exports = {
  normalizeMode,
  normalizePlaceName,
  extractStops,
  resolvePreTripPreferences,
  evaluateTrip,
  aggregateEvaluations,
  compareSamples,
  buildFairnessDiagnostics,
  buildTrends,
};
