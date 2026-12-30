/**
 * frontend/src/pages/PostTripReflectionPage.tsx
 *
 * Post-Trip Review & Reflection page (/reflection/:tripId).
 *   1. Shows every destination from the final approved itinerary (or working itinerary)
 *      so users can confirm each as Visited or Skipped (with optional reason),
 *      without requiring QR ticket scans.
 *   2. Allows adding extra places visited during the journey (origin: 'unplanned').
 *   3. Saves confirmed visits via POST /api/trips/:userId/:tripId/visits
 *      (verificationSource: 'post_trip_review').
 *   4. Feeds holistic trip reflection into research-service → ObservationExtractor → PTKG.
 */

import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { getTrip, recordActualVisits, ActualVisitInput } from '@/lib/researchApi';
import PostTripReflectionForm from '@/components/research/PostTripReflectionForm';

interface ReviewStop {
  placeName: string;
  origin: 'ai_planned' | 'user_added' | 'replaced' | 'unplanned';
  status: 'unconfirmed' | 'visited' | 'skipped';
  reason: string;
  rating: number | '';
}

function collectStopsFromTrip(trip: any): ReviewStop[] {
  const source = Array.isArray(trip?.finalItinerary) && trip.finalItinerary.length > 0
    ? trip.finalItinerary
    : Array.isArray(trip?.itinerary)
      ? trip.itinerary
      : [];
  const existingVisits: any[] = Array.isArray(trip?.actualVisits) ? trip.actualVisits : [];
  const norm = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  const seen = new Set<string>();
  const out: ReviewStop[] = [];

  for (const day of source) {
    for (const act of day?.activities || []) {
      const name = String(act.name || act.activity || '').trim();
      const key = norm(name);
      if (!name || seen.has(key)) continue;
      seen.add(key);
      const match = existingVisits.find((v) => norm(v.placeName) === key);
      out.push({
        placeName: name,
        origin: act.origin || 'ai_planned',
        status: match
          ? (match.visitStatus === 'skipped' || match.visitStatus === 'not_visited' ? 'skipped' : 'visited')
          : 'unconfirmed',
        reason: match?.reason || '',
        rating: typeof match?.rating === 'number' ? match.rating : '',
      });
    }
  }

  // Include any previously confirmed unplanned places
  for (const v of existingVisits) {
    const key = norm(v.placeName);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      placeName: v.placeName,
      origin: v.origin || 'unplanned',
      status: v.visitStatus === 'skipped' || v.visitStatus === 'not_visited' ? 'skipped' : 'visited',
      reason: v.reason || '',
      rating: typeof v.rating === 'number' ? v.rating : '',
    });
  }

  return out;
}

export default function PostTripReflectionPage() {
  const { tripId } = useParams<{ tripId: string }>();
  const navigate = useNavigate();
  const { user: authUser } = useAuth();

  const [trip, setTrip] = useState<any>(null);
  const [stops, setStops] = useState<ReviewStop[]>([]);
  const [extraPlace, setExtraPlace] = useState('');
  const [savingVisits, setSavingVisits] = useState(false);
  const [visitsSavedMsg, setVisitsSavedMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const userId = authUser?.id || authUser?.email || localStorage.getItem('voh_user_id') || '';

  useEffect(() => {
    if (!userId || !tripId) {
      setLoading(false);
      return;
    }
    getTrip(userId, tripId)
      .then((res) => {
        setTrip(res.data);
        setStops(collectStopsFromTrip(res.data));
        setLoading(false);
      })
      .catch(() => {
        setTrip({ destination: 'Your Trip', totalDays: 1, tripId });
        setLoading(false);
      });
  }, [userId, tripId]);

  const updateStop = (idx: number, patch: Partial<ReviewStop>) => {
    setStops((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
    setVisitsSavedMsg(null);
  };

  const addExtraPlace = () => {
    const clean = extraPlace.trim();
    if (!clean) return;
    setStops((prev) => [
      ...prev,
      { placeName: clean, origin: 'unplanned', status: 'visited', reason: '', rating: '' },
    ]);
    setExtraPlace('');
    setVisitsSavedMsg(null);
  };

  const saveVisits = async () => {
    if (!userId || !tripId) return;
    const confirmed: ActualVisitInput[] = stops
      .filter((s) => s.status === 'visited' || s.status === 'skipped')
      .map((s) => ({
        placeName: s.placeName,
        visitStatus: s.status === 'visited' ? 'visited' : 'skipped',
        verificationSource: 'post_trip_review',
        origin: s.origin,
        reason: s.reason.trim() || undefined,
        rating: typeof s.rating === 'number' ? s.rating : undefined,
      }));

    if (confirmed.length === 0) {
      setVisitsSavedMsg('Mark at least one destination as Visited or Skipped first.');
      return;
    }

    setSavingVisits(true);
    try {
      await recordActualVisits(userId, tripId, confirmed);
      setVisitsSavedMsg(`Saved ${confirmed.length} destination review(s) — DEPKG will learn from your confirmed visits & ratings.`);
    } catch {
      setVisitsSavedMsg('Could not reach research service to save visits right now.');
    } finally {
      setSavingVisits(false);
    }
  };

  if (loading) {
    return (
      <div style={styles.loadingBox}>
        <div style={{ fontSize: 40, marginBottom: 12 }}>⏳</div>
        <p>Loading trip details…</p>
      </div>
    );
  }

  return (
    <div style={styles.page}>
      <div style={styles.inner}>
        <button onClick={() => navigate('/profile')} style={styles.backLink}>
          ← Back to Profile
        </button>

        <div style={styles.researchBanner}>
          <span style={{ fontSize: 20 }}>🧠</span>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#1D4ED8' }}>
              Post-Trip Visit Review &amp; Knowledge Graph Update
            </div>
            <div style={{ fontSize: 12, color: '#3B82F6', marginTop: 2 }}>
              Confirm which destinations you actually visited, skipped, or added. QR ticket scans are optional — unconfirmed stops are never treated as visited or disliked.
            </div>
          </div>
        </div>

        {/* Step 1: Confirm Actual Visits */}
        {trip && userId && (
          <div style={styles.card}>
            <div style={{ fontWeight: 700, fontSize: 16, color: '#111827', marginBottom: 4 }}>
              1. Confirm Your Actual Visits — {trip.destination}
            </div>
            <div style={{ fontSize: 12, color: '#6B7280', marginBottom: 14 }}>
              {trip.isFinalized ? 'Loaded from your finalised itinerary.' : 'Loaded from your latest itinerary.'}
            </div>

            {stops.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {stops.map((s, idx) => (
                  <div key={`${s.placeName}-${idx}`} style={styles.stopRow}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, color: '#111827' }}>
                        {s.placeName}{' '}
                        <span style={styles.originTag}>
                          {s.origin === 'unplanned' ? 'Added on trip' : s.origin === 'user_added' ? 'You added' : s.origin === 'replaced' ? 'Replaced' : 'AI planned'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        <button
                          type="button"
                          onClick={() => updateStop(idx, { status: 'visited' })}
                          style={{
                            ...styles.pill,
                            background: s.status === 'visited' ? '#DCFCE7' : '#F3F4F6',
                            color: s.status === 'visited' ? '#166534' : '#374151',
                            borderColor: s.status === 'visited' ? '#86EFAC' : '#D1D5DB',
                          }}
                        >
                          ✓ Visited
                        </button>
                        <button
                          type="button"
                          onClick={() => updateStop(idx, { status: 'skipped' })}
                          style={{
                            ...styles.pill,
                            background: s.status === 'skipped' ? '#FEF3C7' : '#F3F4F6',
                            color: s.status === 'skipped' ? '#92400E' : '#374151',
                            borderColor: s.status === 'skipped' ? '#FCD34D' : '#D1D5DB',
                          }}
                        >
                          ⏭ Skipped
                        </button>
                        <button
                          type="button"
                          onClick={() => updateStop(idx, { status: 'unconfirmed' })}
                          style={{
                            ...styles.pill,
                            background: s.status === 'unconfirmed' ? '#E5E7EB' : '#FFFFFF',
                            color: '#4B5563',
                            borderColor: '#D1D5DB',
                          }}
                        >
                          Not sure
                        </button>

                        {s.status === 'visited' && (
                          <select
                            value={s.rating}
                            onChange={(e) => updateStop(idx, { rating: e.target.value ? Number(e.target.value) : '' })}
                            style={styles.inputSmall}
                          >
                            <option value="">Rating (opt.)</option>
                            {[5, 4, 3, 2, 1].map((n) => (
                              <option key={n} value={n}>{n} / 5</option>
                            ))}
                          </select>
                        )}
                      </div>
                      {(s.status === 'skipped' || s.status === 'visited') && (
                        <input
                          type="text"
                          placeholder={s.status === 'skipped' ? 'Optional reason (e.g. heavy rain, closed, tired)' : 'Optional quick note'}
                          value={s.reason}
                          onChange={(e) => updateStop(idx, { reason: e.target.value })}
                          style={{ ...styles.inputSmall, width: '100%', marginTop: 6 }}
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: 12, color: '#6B7280', marginBottom: 10 }}>
                No planned stops loaded for this trip — you can still add the places you actually visited below.
              </div>
            )}

            {/* Add extra place visited */}
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <input
                type="text"
                placeholder="Add another place you visited during the trip…"
                value={extraPlace}
                onChange={(e) => setExtraPlace(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') addExtraPlace(); }}
                style={{ ...styles.inputSmall, flex: 1, padding: '8px 10px' }}
              />
              <button type="button" onClick={addExtraPlace} style={styles.secondaryBtn}>
                + Add Place
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
              <button type="button" onClick={saveVisits} disabled={savingVisits} style={styles.primaryBtn}>
                {savingVisits ? 'Saving…' : 'Save Visit Confirmations'}
              </button>
              {visitsSavedMsg && <span style={{ fontSize: 12, color: '#166534' }}>{visitsSavedMsg}</span>}
            </div>
          </div>
        )}

        {/* Step 2: Overall Reflection */}
        {trip && userId && (
          <PostTripReflectionForm
            userId={userId}
            tripId={tripId!}
            tripDestination={trip.destination}
            tripDays={trip.totalDays || 1}
            onSuccess={() => {
              setTimeout(() => navigate('/profile'), 500);
            }}
            onCancel={() => navigate('/profile')}
          />
        )}

        {!userId && (
          <div style={styles.authWarning}>
            <p>Please <a href="/auth/login" style={{ color: '#2563EB' }}>log in</a> to save your review and reflection.</p>
          </div>
        )}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh', background: '#F3F4F6',
    display: 'flex', justifyContent: 'center', padding: '2rem 1rem',
  },
  inner: { width: '100%', maxWidth: 780 },
  loadingBox: {
    minHeight: '100vh', display: 'flex', flexDirection: 'column',
    alignItems: 'center', justifyContent: 'center', color: '#555',
  },
  backLink: {
    background: 'none', border: 'none', cursor: 'pointer',
    fontSize: 14, color: '#6B7280', marginBottom: '1rem',
    padding: 0, fontWeight: 600,
  },
  researchBanner: {
    background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 10,
    padding: '12px 16px', display: 'flex', alignItems: 'flex-start',
    gap: 12, marginBottom: '1.25rem',
  },
  card: {
    background: '#FFFFFF', border: '1px solid #E5E7EB', borderRadius: 12,
    padding: '1.25rem', marginBottom: '1.25rem',
    boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
  },
  stopRow: {
    border: '1px solid #E5E7EB', borderRadius: 8, padding: '10px 12px',
    background: '#FAFAFA', display: 'flex', gap: 10, alignItems: 'flex-start',
  },
  originTag: {
    marginLeft: 6, fontSize: 10, padding: '2px 6px', borderRadius: 10,
    background: '#EEF2FF', color: '#4338CA', fontWeight: 600,
  },
  pill: {
    fontSize: 12, fontWeight: 600, padding: '4px 10px', borderRadius: 999,
    border: '1px solid #D1D5DB', cursor: 'pointer',
  },
  inputSmall: {
    fontSize: 12, padding: '5px 8px', borderRadius: 6,
    border: '1px solid #D1D5DB', color: '#111827', background: '#FFFFFF',
  },
  primaryBtn: {
    padding: '8px 16px', background: '#2563EB', color: '#FFFFFF',
    border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer',
  },
  secondaryBtn: {
    padding: '8px 12px', background: '#F3F4F6', color: '#111827',
    border: '1px solid #D1D5DB', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer',
  },
  authWarning: {
    background: '#FEF3C7', border: '1px solid #FCD34D', borderRadius: 10,
    padding: '1rem', textAlign: 'center', marginTop: '1rem',
  },
};
