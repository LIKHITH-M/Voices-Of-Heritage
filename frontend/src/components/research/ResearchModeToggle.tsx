/**
 * frontend/src/components/research/ResearchModeToggle.tsx
 *
 * Planning Mode selector:
 *   - General Planning: uses only the user's current trip requirements
 *   - Personalised Planning: adds DEPKG/PTKG preferences, past trips, feedback & RAG heritage data
 */

import React from 'react';

export type PlannerMode = 'general' | 'personalized';

export function normalizePlannerMode(mode?: string | null): PlannerMode {
  const m = String(mode || '').trim().toLowerCase();
  if (m === 'baseline' || m === 'general') return 'general';
  if (m === 'research' || m === 'personalized' || m === 'personalised') return 'personalized';
  return 'personalized';
}

interface Props {
  mode: PlannerMode | 'baseline' | 'research';
  onChange: (mode: PlannerMode) => void;
  className?: string;
}

export const ResearchModeToggle: React.FC<Props> = ({ mode, onChange, className = '' }) => {
  const current = normalizePlannerMode(mode);

  return (
    <div className={`rounded-xl border border-amber-500/30 bg-amber-950/20 p-3.5 backdrop-blur-sm ${className}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-amber-400">
              Planning Mode
            </span>
          </div>
          <p className="text-xs text-neutral-300 mt-0.5">
            Choose one mode to generate your itinerary. Outcomes are evaluated later against your customisations and actual visits.
          </p>
        </div>

        {/* Toggle Pills */}
        <div className="inline-flex rounded-lg bg-neutral-900/80 p-1 border border-neutral-700/60 self-start sm:self-auto shrink-0">
          <button
            type="button"
            onClick={() => onChange('general')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all flex items-center gap-1.5 ${
              current === 'general'
                ? 'bg-neutral-700 text-white shadow-sm font-semibold'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <span>📄</span>
            <span>General Planning</span>
          </button>

          <button
            type="button"
            onClick={() => onChange('personalized')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all flex items-center gap-1.5 ${
              current === 'personalized'
                ? 'bg-gradient-to-r from-amber-600 to-amber-700 text-white shadow-sm font-semibold ring-1 ring-amber-400/50'
                : 'text-neutral-400 hover:text-amber-200'
            }`}
          >
            <span>🧠</span>
            <span>Personalised Planning</span>
          </button>
        </div>
      </div>

      {/* Mode Description Banner */}
      <div className="mt-2.5 pt-2 border-t border-amber-500/15 text-[11px] leading-relaxed text-neutral-400">
        {current === 'general' ? (
          <span className="text-neutral-300">
            <strong className="text-neutral-200">General Planning:</strong> Generates an itinerary using only your current trip requirements without historical travel preferences.
          </span>
        ) : (
          <span className="text-amber-200/90">
            <strong className="text-amber-300">Personalised Planning:</strong> Uses your current requirements together with your DEPKG/PTKG preferences, previous trips, feedback, and RAG heritage knowledge.
          </span>
        )}
      </div>
    </div>
  );
};
