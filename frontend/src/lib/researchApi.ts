/**
 * frontend/src/lib/researchApi.ts
 *
 * Axios client for the VoH Research Service (port 5003).
 * This is the ONLY file that should import from VITE_RESEARCH_SERVICE_URL.
 *
 * Usage:
 *   import researchApi from '@/lib/researchApi';
 *   await researchApi.post('/feedback', { userId, payload });
 */

import axios from 'axios';
import { auth } from '@/lib/firebase';

const BASE_URL =
  import.meta.env.VITE_RESEARCH_SERVICE_URL || 'http://localhost:5003/api';

const researchApi = axios.create({
  baseURL: BASE_URL,
  timeout: 15000,
  headers: { 'Content-Type': 'application/json' },
});

// Attach Firebase ID token to every request (same pattern as api.ts)
export async function getResearchAuthHeaders(extraHeaders: Record<string, string> = {}): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extraHeaders };
  try {
    const currentUser = auth.currentUser;
    if (currentUser) {
      const token = await currentUser.getIdToken();
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Let the server return 401 if token retrieval fails
  }
  return headers;
}

researchApi.interceptors.request.use(async (config) => {
  const authHeaders = await getResearchAuthHeaders();
  if (authHeaders.Authorization) {
    config.headers.Authorization = authHeaders.Authorization;
  }
  return config;
});

// ─── Typed helper functions ───────────────────────────────────────────────────

export interface SiteFeedbackPayload {
  userId: string;
  tripId?: string;
  payload: {
    siteId: string;
    siteName: string;
    satisfactionRating: number;       // 1–5
    activities?: string[];
    feedbackTags?: string[];
    notes?: string;
    duration?: number;                // minutes
    timeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night';
    crowdLevel?: 'low' | 'mid' | 'high';
    transportMode?: string;
    weather?: string;
    companions?: number;
    wouldRecommend?: boolean;
    wouldRevisit?: boolean;
  };
}

export interface TripReflectionPayload {
  userId: string;
  tripId: string;
  payload: {
    overallSatisfaction: number;      // 1–5
    bestMoment?: string;
    wouldChange?: string[];
    dimensionRatings?: {
      heritage_value?: number;
      food_quality?: number;
      accommodation?: number;
      transport?: number;
      crowd_comfort?: number;
      value_for_money?: number;
      guide_quality?: number;
      accessibility?: number;
    };
    preferencesDiscovered?: string[];
    notes?: string;
  };
}

/** Record a post-visit feedback event for a heritage site */
export async function submitSiteFeedback(data: SiteFeedbackPayload) {
  const res = await researchApi.post('/feedback', data);
  return res.data;
}

/** Record a post-trip holistic reflection */
export async function submitTripReflection(data: TripReflectionPayload) {
  const res = await researchApi.post('/reflection', data);
  return res.data;
}

/** Record any generic implicit event (search, bookmark, map click, etc.) */
export async function recordEvent(data: {
  userId: string;
  tripId?: string;
  eventType: string;
  payload: Record<string, unknown>;
  source?: string;
}) {
  const res = await researchApi.post('/experiences', data);
  return res.data;
}

/** Get user's experience history */
export async function getExperiences(
  userId: string,
  options?: { limit?: number; offset?: number; eventType?: string }
) {
  const res = await researchApi.get(`/experiences/${userId}`, { params: options });
  return res.data;
}

/** Save a generated trip to the backend */
export async function saveTrip(tripData: Record<string, unknown>) {
  const res = await researchApi.post('/trips', tripData);
  return res.data;
}

/** Get user's trip history from backend */
export async function getUserTrips(
  userId: string,
  options?: { limit?: number; offset?: number; status?: string }
) {
  const res = await researchApi.get(`/trips/${userId}`, { params: options });
  return res.data;
}

/** Get single trip */
export async function getTrip(userId: string, tripId: string) {
  const res = await researchApi.get(`/trips/${userId}/${tripId}`);
  return res.data;
}

/** Update trip status or itinerary */
export async function updateTrip(
  userId: string,
  tripId: string,
  data: { status?: string; overallSatisfaction?: number; itinerary?: any[]; modificationEvent?: any }
) {
  const res = await researchApi.put(`/trips/${userId}/${tripId}`, data);
  return res.data;
}

/** Finalise the current itinerary as the final user-approved plan (does NOT mark visits) */
export async function finalizeTrip(userId: string, tripId: string, itinerary?: any[]) {
  const res = await researchApi.post(`/trips/${userId}/${tripId}/finalize`, itinerary ? { itinerary } : {});
  return res.data;
}

export interface ActualVisitInput {
  placeName: string;
  siteId?: string;
  visitStatus: 'visited' | 'partially_visited' | 'skipped' | 'not_visited' | 'cancelled' | 'different_from_planned';
  verificationSource?: 'user_confirmed' | 'post_trip_review' | 'qr_scan' | 'unconfirmed';
  origin?: 'ai_planned' | 'user_added' | 'replaced' | 'unplanned';
  reason?: string;
  rating?: number;
  visitedAt?: string;
}

/** Save explicitly confirmed visits, skips, or unplanned additions (QR scan optional) */
export async function recordActualVisits(userId: string, tripId: string, visits: ActualVisitInput[]) {
  const res = await researchApi.post(`/trips/${userId}/${tripId}/visits`, { visits });
  return res.data;
}

export default researchApi;

