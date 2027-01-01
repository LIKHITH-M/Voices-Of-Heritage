/**
 * frontend/src/pages/EvaluationDashboardPage.tsx
 *
 * Behaviour-grounded Evaluation Dashboard for Voices of Heritage.
 * Compares General Planning vs. Personalised Planning using ACTUAL trip data:
 *   - Original AI-generated itinerary vs. user customisations (retained, removed, replaced, added)
 *   - Actual visits, skipped stops, and unplanned additions
 *   - Preference match of actually visited destinations
 *   - Post-trip satisfaction & site ratings
 *   - Historical monthly trends
 *
 * ZERO hardcoded or fabricated metrics are ever displayed.
 */

import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import VoHLogo from '@/components/VoHLogo';
import { useAuth } from '@/context/AuthContext';
import { getResearchAuthHeaders } from '@/lib/researchApi';

const RESEARCH_API = import.meta.env.VITE_RESEARCH_SERVICE_URL || 'http://localhost:5003/api';

interface ModeAggregate {
  count: number;
  tripsWithCustomizations: number;
  tripsWithVisits: number;
  tripsWithFeedback: number;
  avgRetentionRate: number | null;
  avgRemovedOrReplacedRate: number | null;
  avgAddedCount: number | null;
  avgReorderedCount: number | null;
  avgModificationCount: number | null;
  avgVisitAdherenceRate: number | null;
  avgAdjustedVisitAdherenceRate?: number | null;
  avgVisitedUserAddedCount?: number | null;
  avgUnplannedVisitedCount: number | null;
  avgVisitedPreferenceMatchRate: number | null;
  avgSiteRating: number | null;
  avgSatisfaction: number | null;
}

interface SampleComparison {
  sufficientSample: boolean;
  nPersonalized: number;
  nGeneral: number;
  tStat: number | null;
  df: number | null;
  cohensD: number | null;
  significantAt05: boolean | null;
}

interface FairnessDiagnostics {
  destinationOverlapCount: number;
  overlappingDestinations: string[];
  personalizedAvgDays: number | null;
  generalAvgDays: number | null;
  warnings: string[];
  pairedUserCount: number;
  pairedRetentionDelta: number | null;
  pairedAdherenceDelta: number | null;
  pairedSatisfactionDelta: number | null;
}

interface TrendPoint {
  period: string;
  generalCount: number;
  personalizedCount: number;
  generalRetention: number | null;
  personalizedRetention: number | null;
  generalAdherence: number | null;
  personalizedAdherence: number | null;
  generalSatisfaction: number | null;
  personalizedSatisfaction: number | null;
}

interface EvaluatedTrip {
  tripId: string;
  destination: string;
  mode: 'general' | 'personalized';
  status: string;
  createdAt: string;
  totalDays: number;
  originalCount: number;
  retainedCount: number;
  removedCount: number;
  replacedCount: number;
  addedCount: number;
  reorderedCount: number;
  modificationCount: number;
  modificationReasons: string[];
  visitedRecommendedCount: number;
  skippedCount: number;
  externalSkipCount: number;
  unplannedVisitedCount: number;
  retentionRate: number | null;
  removedOrReplacedRate: number | null;
  visitAdherenceRate: number | null;
  visitedPreferenceMatchRate: number | null;
  avgSiteRating: number | null;
  overallSatisfaction: number | null;
}

interface EvaluationResponse {
  methodology: string;
  scope: 'all' | 'user';
  totalTrips: number;
  tripsWithCustomizations: number;
  tripsWithVisits: number;
  tripsWithFeedback: number;
  dataNote: string | null;
  general: ModeAggregate;
  personalized: ModeAggregate;
  statistics?: {
    retention: SampleComparison;
    visitAdherence: SampleComparison;
    satisfaction: SampleComparison;
  };
  fairness?: FairnessDiagnostics;
  trends: TrendPoint[];
  trips: EvaluatedTrip[];
}

function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return `${Math.round(val * 100)}%`;
}

function fmtNum(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return val.toFixed(digits);
}

function fmtDeltaPct(pers: number | null | undefined, gen: number | null | undefined): { text: string; tone: string } {
  if (pers === null || pers === undefined || gen === null || gen === undefined) {
    return { text: 'Need both modes', tone: 'text-neutral-500' };
  }
  const diff = Math.round((pers - gen) * 100);
  if (diff === 0) return { text: '0 pts', tone: 'text-neutral-400' };
  return {
    text: `${diff > 0 ? '+' : ''}${diff} pts`,
    tone: diff > 0 ? 'text-emerald-400' : 'text-rose-400',
  };
}

function fmtDeltaNum(pers: number | null | undefined, gen: number | null | undefined, unit = ''): { text: string; tone: string } {
  if (pers === null || pers === undefined || gen === null || gen === undefined) {
    return { text: 'Need both modes', tone: 'text-neutral-500' };
  }
  const diff = Number((pers - gen).toFixed(2));
  if (diff === 0) return { text: `0${unit}`, tone: 'text-neutral-400' };
  return {
    text: `${diff > 0 ? '+' : ''}${diff}${unit}`,
    tone: diff > 0 ? 'text-emerald-400' : 'text-amber-300',
  };
}

/* ── Zero-dependency SVG Grouped Comparison Bar Chart ── */
const ComparisonBarChart: React.FC<{ general: ModeAggregate; personalized: ModeAggregate }> = ({ general, personalized }) => {
  const items = [
    { label: 'Retained', gen: general.avgRetentionRate, pers: personalized.avgRetentionRate },
    { label: 'Visited', gen: general.avgVisitAdherenceRate, pers: personalized.avgVisitAdherenceRate },
    { label: 'Pref Match', gen: general.avgVisitedPreferenceMatchRate, pers: personalized.avgVisitedPreferenceMatchRate },
    {
      label: 'Satisfaction',
      gen: general.avgSatisfaction !== null ? general.avgSatisfaction / 5 : null,
      pers: personalized.avgSatisfaction !== null ? personalized.avgSatisfaction / 5 : null,
    },
  ];

  const hasAny = items.some((i) => i.gen !== null || i.pers !== null);
  if (!hasAny) {
    return <div className="py-10 text-center text-xs text-neutral-500">Not enough recorded trip data to draw this chart yet.</div>;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4 text-[11px] text-neutral-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" /> Personalised Planning
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-sky-500 inline-block" /> General Planning
        </span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-5 pt-2">
        {items.map((item) => {
          const persH = item.pers !== null ? Math.max(4, Math.round(item.pers * 100)) : 0;
          const genH = item.gen !== null ? Math.max(4, Math.round(item.gen * 100)) : 0;
          return (
            <div key={item.label} className="flex flex-col items-center">
              <div className="h-36 w-full flex items-end justify-center gap-2 border-b border-neutral-800 px-2">
                <div className="flex flex-col items-center gap-1 w-9">
                  <span className="text-[10px] text-amber-300 font-medium">{fmtPct(item.pers)}</span>
                  <div
                    className="w-full rounded-t bg-gradient-to-t from-amber-600 to-amber-400 transition-all"
                    style={{ height: item.pers !== null ? `${persH}%` : '2px', opacity: item.pers !== null ? 1 : 0.2 }}
                    title={`Personalised: ${fmtPct(item.pers)}`}
                  />
                </div>
                <div className="flex flex-col items-center gap-1 w-9">
                  <span className="text-[10px] text-sky-300 font-medium">{fmtPct(item.gen)}</span>
                  <div
                    className="w-full rounded-t bg-gradient-to-t from-sky-600 to-sky-400 transition-all"
                    style={{ height: item.gen !== null ? `${genH}%` : '2px', opacity: item.gen !== null ? 1 : 0.2 }}
                    title={`General: ${fmtPct(item.gen)}`}
                  />
                </div>
              </div>
              <span className="mt-2 text-[11px] font-medium text-neutral-300">{item.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ── Zero-dependency SVG Historical Trend Chart ── */
const TrendLineChart: React.FC<{ trends: TrendPoint[] }> = ({ trends }) => {
  const [metric, setMetric] = useState<'retention' | 'adherence' | 'satisfaction'>('retention');

  if (trends.length === 0) {
    return <div className="py-10 text-center text-xs text-neutral-500">No dated trips available for historical trends yet.</div>;
  }

  const getVals = (t: TrendPoint) => {
    if (metric === 'retention') return { pers: t.personalizedRetention, gen: t.generalRetention };
    if (metric === 'adherence') return { pers: t.personalizedAdherence, gen: t.generalAdherence };
    return {
      pers: t.personalizedSatisfaction !== null ? t.personalizedSatisfaction / 5 : null,
      gen: t.generalSatisfaction !== null ? t.generalSatisfaction / 5 : null,
    };
  };

  const w = 560;
  const h = 180;
  const padX = 36;
  const padY = 20;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;

  const xAt = (i: number) => (trends.length === 1 ? w / 2 : padX + (i / (trends.length - 1)) * plotW);
  const yAt = (v: number) => padY + (1 - Math.min(1, Math.max(0, v))) * plotH;

  const buildPath = (key: 'pers' | 'gen') => {
    const pts: Array<{ x: number; y: number; v: number; period: string }> = [];
    trends.forEach((t, i) => {
      const val = getVals(t)[key];
      if (val !== null) pts.push({ x: xAt(i), y: yAt(val), v: val, period: t.period });
    });
    const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    return { pts, d };
  };

  const persSeries = buildPath('pers');
  const genSeries = buildPath('gen');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg bg-neutral-800/80 p-0.5 text-[11px]">
          {(['retention', 'adherence', 'satisfaction'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMetric(m)}
              className={`px-2.5 py-1 rounded-md capitalize transition ${
                metric === m ? 'bg-amber-500/25 text-amber-300 font-semibold' : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-[10px] text-neutral-400">
          <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400" /> Personalised</span>
          <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-400" /> General</span>
        </div>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-48 overflow-visible">
        {[0, 0.5, 1].map((tick) => (
          <g key={tick}>
            <line x1={padX} x2={w - padX} y1={yAt(tick)} y2={yAt(tick)} stroke="#262626" strokeDasharray="3 3" />
            <text x={padX - 6} y={yAt(tick) + 3} textAnchor="end" fill="#737373" fontSize="9">
              {metric === 'satisfaction' ? (tick * 5).toFixed(1) : `${Math.round(tick * 100)}%`}
            </text>
          </g>
        ))}

        {persSeries.d && <path d={persSeries.d} fill="none" stroke="#f59e0b" strokeWidth="2.2" />}
        {genSeries.d && <path d={genSeries.d} fill="none" stroke="#38bdf8" strokeWidth="2.2" />}

        {persSeries.pts.map((p) => (
          <circle key={`p-${p.period}`} cx={p.x} cy={p.y} r="3.5" fill="#f59e0b">
            <title>{`Personalised (${p.period}): ${Math.round(p.v * 100)}%`}</title>
          </circle>
        ))}
        {genSeries.pts.map((p) => (
          <circle key={`g-${p.period}`} cx={p.x} cy={p.y} r="3.5" fill="#38bdf8">
            <title>{`General (${p.period}): ${Math.round(p.v * 100)}%`}</title>
          </circle>
        ))}

        {trends.map((t, i) => (
          <text key={t.period} x={xAt(i)} y={h - 2} textAnchor="middle" fill="#a3a3a3" fontSize="9">
            {t.period}
          </text>
        ))}
      </svg>
    </div>
  );
};

export const EvaluationDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const [scope, setScope] = useState<'all' | 'user'>('all');
  const [data, setData] = useState<EvaluationResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchMetrics = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const uid = user?.id || localStorage.getItem('voh_user_id');
      const url =
        scope === 'user' && uid
          ? `${RESEARCH_API}/research/evaluation/metrics/${encodeURIComponent(uid)}`
          : `${RESEARCH_API}/research/evaluation/metrics`;
      const headers = await getResearchAuthHeaders();
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`Research service responded with ${res.status}`);
      const json = await res.json();
      if (!json.success || !json.data) throw new Error(json.error || 'Invalid evaluation payload');
      setData(json.data);
    } catch (err: any) {
      setData(null);
      setError(err?.message || 'Unable to reach evaluation service');
    } finally {
      setIsLoading(false);
    }
  }, [scope, user?.id]);

  useEffect(() => {
    fetchMetrics();
  }, [fetchMetrics]);

  const g = data?.general;
  const p = data?.personalized;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 font-sans">
      {/* Top Navigation Bar */}
      <header className="border-b border-neutral-800 bg-neutral-900/60 backdrop-blur sticky top-0 z-40 px-4 py-3 sm:px-8 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2">
            <VoHLogo size={28} />
            <span className="font-bold text-amber-500 tracking-tight text-sm">Voices of Heritage</span>
          </Link>
          <span className="text-neutral-600">/</span>
          <span className="text-xs font-semibold text-neutral-300">Evaluation Dashboard</span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <Link
            to="/journal-planner"
            className="px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-medium transition"
          >
            ← Back to Planner
          </Link>
          <Link
            to="/experiences"
            className="px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-medium transition"
          >
            Experiences
          </Link>
          <Link
            to="/profile"
            className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-medium border border-amber-500/40 transition"
          >
            Profile
          </Link>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        {/* Header */}
        <div className="border-b border-neutral-800 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <VoHLogo size={32} />
              <h1 className="text-2xl font-bold tracking-tight text-white">
                Personalisation Evaluation Dashboard
              </h1>
            </div>
            <p className="mt-2 text-sm text-neutral-400 max-w-3xl leading-relaxed">
              Compares <strong className="text-sky-300">General Planning</strong> vs.{' '}
              <strong className="text-amber-300">Personalised Planning</strong> using actual trip behaviour —
              retained stops, customisations, confirmed visits, skipped/unplanned stops, preference match of visited places, and post-trip satisfaction.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg bg-neutral-900 border border-neutral-800 p-1 text-xs">
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`px-3 py-1 rounded-md transition ${scope === 'all' ? 'bg-amber-500/20 text-amber-300 font-semibold' : 'text-neutral-400 hover:text-neutral-200'}`}
              >
                All Trips
              </button>
              <button
                type="button"
                onClick={() => setScope('user')}
                className={`px-3 py-1 rounded-md transition ${scope === 'user' ? 'bg-amber-500/20 text-amber-300 font-semibold' : 'text-neutral-400 hover:text-neutral-200'}`}
              >
                My Trips
              </button>
            </div>
            <button
              type="button"
              onClick={fetchMetrics}
              className="px-3 py-1.5 rounded-lg bg-neutral-900 border border-neutral-800 hover:border-neutral-700 text-xs text-neutral-300 transition"
            >
              ↻ Refresh
            </button>
          </div>
        </div>

        {/* Loading / Offline / Empty states */}
        {isLoading ? (
          <div className="py-20 text-center text-neutral-400 text-sm">Loading real trip evaluation metrics…</div>
        ) : error ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-6 text-sm text-rose-200 space-y-2">
            <div className="font-semibold">Evaluation service unavailable</div>
            <p className="text-xs text-rose-200/80">{error}. Start the research service (`port 5003`) with MongoDB connected to view live metrics. No fabricated fallback data is shown.</p>
          </div>
        ) : !data || data.totalTrips === 0 ? (
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-8 text-center space-y-3">
            <div className="text-3xl">🧭</div>
            <h2 className="text-lg font-semibold text-white">No real trip evaluation data yet</h2>
            <p className="text-xs text-neutral-400 max-w-xl mx-auto leading-relaxed">
              {data?.dataNote || 'Generate an itinerary in General Planning or Personalised Planning, customise it, record your actual visits, and submit post-trip feedback. Real comparisons will appear here automatically.'}
            </p>
            <div className="pt-2">
              <Link
                to="/journal-planner"
                className="inline-flex px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-xs transition"
              >
                Plan a Trip →
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {data.dataNote && (
              <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 px-4 py-3 text-xs text-amber-200/90">
                ℹ️ {data.dataNote}
              </div>
            )}

            {/* Fairness & Statistical Rigor Panel */}
            {(data.fairness?.warnings?.length || data.fairness?.pairedUserCount || data.statistics) ? (
              <div className="rounded-xl border border-neutral-800 bg-neutral-900/80 p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-neutral-200">Fairness &amp; Statistical Validity Checks</span>
                  <span className="text-[11px] text-neutral-500">
                    Overlapping destinations: {data.fairness?.destinationOverlapCount ?? 0} · Paired users (tried both modes): {data.fairness?.pairedUserCount ?? 0}
                  </span>
                </div>
                {data.fairness?.warnings && data.fairness.warnings.length > 0 && (
                  <ul className="space-y-1 text-[11px] text-amber-200/90 list-disc pl-4">
                    {data.fairness.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}
                {data.statistics && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                    {[
                      { label: 'Retention', s: data.statistics.retention },
                      { label: 'Visit Adherence', s: data.statistics.visitAdherence },
                      { label: 'Satisfaction', s: data.statistics.satisfaction },
                    ].map(({ label, s }) => (
                      <div key={label} className="rounded-lg bg-neutral-950/60 border border-neutral-800 px-3 py-2">
                        <div className="text-[10px] text-neutral-400 uppercase">{label} (Welch&apos;s t-test)</div>
                        {s.sufficientSample ? (
                          <div className="mt-0.5 text-[11px] text-neutral-200">
                            t={s.tStat} (df={s.df}) · d={s.cohensD} ·{' '}
                            <span className={s.significantAt05 ? 'text-emerald-400 font-semibold' : 'text-neutral-400'}>
                              {s.significantAt05 ? 'p < 0.05' : 'not sig.'}
                            </span>
                          </div>
                        ) : (
                          <div className="mt-0.5 text-[11px] text-neutral-500">
                            Insufficient sample (n={s.nPersonalized} vs {s.nGeneral})
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            {/* KPI Comparison Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  label: 'Destination Retention',
                  pers: fmtPct(p?.avgRetentionRate),
                  gen: fmtPct(g?.avgRetentionRate),
                  delta: fmtDeltaPct(p?.avgRetentionRate, g?.avgRetentionRate),
                  sub: 'Original AI stops kept in final plan',
                },
                {
                  label: 'Visit Adherence',
                  pers: fmtPct(p?.avgVisitAdherenceRate),
                  gen: fmtPct(g?.avgVisitAdherenceRate),
                  delta: fmtDeltaPct(p?.avgVisitAdherenceRate, g?.avgVisitAdherenceRate),
                  sub: 'Recommended stops actually visited',
                },
                {
                  label: 'Visited Preference Match',
                  pers: fmtPct(p?.avgVisitedPreferenceMatchRate),
                  gen: fmtPct(g?.avgVisitedPreferenceMatchRate),
                  delta: fmtDeltaPct(p?.avgVisitedPreferenceMatchRate, g?.avgVisitedPreferenceMatchRate),
                  sub: 'Visited stops matching learned likes',
                },
                {
                  label: 'Post-Trip Satisfaction',
                  pers: p?.avgSatisfaction !== null && p?.avgSatisfaction !== undefined ? `${fmtNum(p.avgSatisfaction, 2)}/5` : '—',
                  gen: g?.avgSatisfaction !== null && g?.avgSatisfaction !== undefined ? `${fmtNum(g.avgSatisfaction, 2)}/5` : '—',
                  delta: fmtDeltaNum(p?.avgSatisfaction, g?.avgSatisfaction, '/5'),
                  sub: 'User reflection rating (1–5)',
                },
              ].map((card) => (
                <div key={card.label} className="p-4 rounded-xl bg-neutral-900 border border-neutral-800 flex flex-col justify-between">
                  <div>
                    <div className="text-[11px] font-semibold text-neutral-400 uppercase tracking-wide">{card.label}</div>
                    <div className="text-2xl font-bold text-amber-300 mt-1">
                      {card.pers}
                      <span className="text-xs font-normal text-sky-300/90 ml-2">vs {card.gen} gen</span>
                    </div>
                  </div>
                  <div className="mt-3 pt-2 border-t border-neutral-800 flex items-center justify-between text-[11px]">
                    <span className={`font-semibold ${card.delta.tone}`}>{card.delta.text}</span>
                    <span className="text-neutral-500 text-right">{card.sub}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Charts Row */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl bg-neutral-900 border border-neutral-800 p-5">
                <h3 className="text-sm font-semibold text-white mb-1">General vs. Personalised Comparison</h3>
                <p className="text-[11px] text-neutral-500 mb-4">
                  Sample sizes — Personalised: {p?.count ?? 0} trips · General: {g?.count ?? 0} trips
                </p>
                <ComparisonBarChart general={g!} personalized={p!} />
              </div>

              <div className="rounded-xl bg-neutral-900 border border-neutral-800 p-5">
                <h3 className="text-sm font-semibold text-white mb-1">Historical Monthly Trends</h3>
                <p className="text-[11px] text-neutral-500 mb-3">
                  Tracks how plan outcomes evolve over time as DEPKG learns from real trips
                </p>
                <TrendLineChart trends={data.trends} />
              </div>
            </div>

            {/* Head-to-Head Summary Table */}
            <div className="rounded-xl bg-neutral-900 border border-neutral-800 overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-white text-sm">Behavioural Metric Comparison</h3>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    Modifications are not automatically treated as failures — users customise itineraries for schedule, weather, budget, or curiosity.
                  </p>
                </div>
                <span className="text-xs text-neutral-400">
                  {data.totalTrips} trips · {data.tripsWithCustomizations} customised · {data.tripsWithVisits} with visits · {data.tripsWithFeedback} rated
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-800/50 text-neutral-400 border-b border-neutral-800">
                    <tr>
                      <th className="px-6 py-3 font-medium">Metric</th>
                      <th className="px-6 py-3 font-medium text-amber-300">Personalised (n={p?.count ?? 0})</th>
                      <th className="px-6 py-3 font-medium text-sky-300">General (n={g?.count ?? 0})</th>
                      <th className="px-6 py-3 font-medium">Difference</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/70">
                    {[
                      { label: 'Avg Destinations Retained', p: fmtPct(p?.avgRetentionRate), g: fmtPct(g?.avgRetentionRate), d: fmtDeltaPct(p?.avgRetentionRate, g?.avgRetentionRate) },
                      { label: 'Avg Removed / Replaced', p: fmtPct(p?.avgRemovedOrReplacedRate), g: fmtPct(g?.avgRemovedOrReplacedRate), d: fmtDeltaPct(p?.avgRemovedOrReplacedRate, g?.avgRemovedOrReplacedRate) },
                      { label: 'Avg New Places Added / Trip', p: fmtNum(p?.avgAddedCount), g: fmtNum(g?.avgAddedCount), d: fmtDeltaNum(p?.avgAddedCount, g?.avgAddedCount) },
                      { label: 'Avg Modifications / Trip', p: fmtNum(p?.avgModificationCount), g: fmtNum(g?.avgModificationCount), d: fmtDeltaNum(p?.avgModificationCount, g?.avgModificationCount) },
                      { label: 'Avg Visit Adherence', p: fmtPct(p?.avgVisitAdherenceRate), g: fmtPct(g?.avgVisitAdherenceRate), d: fmtDeltaPct(p?.avgVisitAdherenceRate, g?.avgVisitAdherenceRate) },
                      { label: 'Adjusted Adherence (excl. ext. skips)', p: fmtPct(p?.avgAdjustedVisitAdherenceRate), g: fmtPct(g?.avgAdjustedVisitAdherenceRate), d: fmtDeltaPct(p?.avgAdjustedVisitAdherenceRate, g?.avgAdjustedVisitAdherenceRate) },
                      { label: 'Avg User-Added Stops Visited', p: fmtNum(p?.avgVisitedUserAddedCount), g: fmtNum(g?.avgVisitedUserAddedCount), d: fmtDeltaNum(p?.avgVisitedUserAddedCount, g?.avgVisitedUserAddedCount) },
                      { label: 'Avg Unplanned Places Visited', p: fmtNum(p?.avgUnplannedVisitedCount), g: fmtNum(g?.avgUnplannedVisitedCount), d: fmtDeltaNum(p?.avgUnplannedVisitedCount, g?.avgUnplannedVisitedCount) },
                      { label: 'Visited Preference Match', p: fmtPct(p?.avgVisitedPreferenceMatchRate), g: fmtPct(g?.avgVisitedPreferenceMatchRate), d: fmtDeltaPct(p?.avgVisitedPreferenceMatchRate, g?.avgVisitedPreferenceMatchRate) },
                      { label: 'Avg Site Rating (1–5)', p: fmtNum(p?.avgSiteRating, 2), g: fmtNum(g?.avgSiteRating, 2), d: fmtDeltaNum(p?.avgSiteRating, g?.avgSiteRating) },
                      { label: 'Avg Post-Trip Satisfaction (1–5)', p: fmtNum(p?.avgSatisfaction, 2), g: fmtNum(g?.avgSatisfaction, 2), d: fmtDeltaNum(p?.avgSatisfaction, g?.avgSatisfaction) },
                    ].map((row) => (
                      <tr key={row.label} className="hover:bg-neutral-800/30">
                        <td className="px-6 py-3 text-neutral-200 font-medium">{row.label}</td>
                        <td className="px-6 py-3 text-amber-200">{row.p}</td>
                        <td className="px-6 py-3 text-sky-200">{row.g}</td>
                        <td className={`px-6 py-3 font-medium ${row.d.tone}`}>{row.d.text}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Per-Trip Evaluation Table */}
            <div className="rounded-xl bg-neutral-900 border border-neutral-800 overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-800">
                <h3 className="font-semibold text-white text-sm">Evaluated Trips</h3>
                <p className="text-[11px] text-neutral-500 mt-0.5">Actual plan-vs-customisation-vs-visit breakdown for each saved trip</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-800/50 text-neutral-400 border-b border-neutral-800">
                    <tr>
                      <th className="px-4 py-3 font-medium">Destination</th>
                      <th className="px-4 py-3 font-medium">Mode</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium text-center">Retained</th>
                      <th className="px-4 py-3 font-medium text-center">Rem / Repl</th>
                      <th className="px-4 py-3 font-medium text-center">Added</th>
                      <th className="px-4 py-3 font-medium text-center">Visited / Skip</th>
                      <th className="px-4 py-3 font-medium text-center">Unplanned</th>
                      <th className="px-4 py-3 font-medium text-center">Rating</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/70">
                    {data.trips.map((t) => (
                      <tr key={t.tripId} className="hover:bg-neutral-800/30">
                        <td className="px-4 py-3">
                          <div className="text-neutral-100 font-medium">{t.destination}</div>
                          <div className="text-[10px] text-neutral-500">
                            {t.totalDays}d · {t.createdAt ? new Date(t.createdAt).toLocaleDateString('en-IN') : '—'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              t.mode === 'personalized'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                            }`}
                          >
                            {t.mode === 'personalized' ? 'Personalised' : 'General'}
                          </span>
                        </td>
                        <td className="px-4 py-3 capitalize text-neutral-300">{t.status}</td>
                        <td className="px-4 py-3 text-center text-neutral-200">
                          {t.retainedCount}/{t.originalCount} <span className="text-neutral-500">({fmtPct(t.retentionRate)})</span>
                        </td>
                        <td className="px-4 py-3 text-center text-neutral-300">
                          {t.removedCount} / {t.replacedCount}
                        </td>
                        <td className="px-4 py-3 text-center text-neutral-300">{t.addedCount}</td>
                        <td className="px-4 py-3 text-center text-neutral-300">
                          {t.visitedRecommendedCount} / {t.skippedCount}
                          {t.externalSkipCount > 0 && (
                            <span className="text-[10px] text-amber-300 block" title="Skipped due to external reasons">
                              ({t.externalSkipCount} ext.)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center text-neutral-300">{t.unplannedVisitedCount}</td>
                        <td className="px-4 py-3 text-center text-amber-300 font-medium">
                          {t.overallSatisfaction !== null ? `${t.overallSatisfaction}/5` : t.avgSiteRating !== null ? `${t.avgSiteRating}/5` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default EvaluationDashboardPage;
