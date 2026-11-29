import type { RiskCategory } from '../types/project'
import { RiskCategoryBadge } from './badges'

const categoryRingColor: Record<RiskCategory, string> = {
  Low: '#16a34a',
  Moderate: '#d97706',
  High: '#ea580c',
  Critical: '#dc2626',
}

/**
 * Headline score = the highest CVSS base score (0.0-10.0, FIRST.org CVSS v3.1 / v4.0)
 * among the project's known vulnerabilities. Score 0 with findings means none of the
 * advisories published a CVSS vector, so only the advisory's severity label is shown.
 */
export function RiskScoreCard({
  score,
  category,
  hasFindings = score > 0,
}: {
  score: number
  category: RiskCategory
  hasFindings?: boolean
}) {
  const clamped = Math.max(0, Math.min(score, 10))
  const circumference = 2 * Math.PI * 54
  const offset = circumference * (1 - clamped / 10)
  const unscored = hasFindings && clamped === 0

  return (
    <div className="flex items-center gap-6 rounded-xl border border-slate-200 bg-white p-6">
      <div className="relative h-32 w-32 shrink-0">
        <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
          <circle cx="60" cy="60" r="54" fill="none" stroke="#e2e8f0" strokeWidth="10" />
          <circle
            cx="60"
            cy="60"
            r="54"
            fill="none"
            stroke={categoryRingColor[category]}
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-3xl font-semibold text-slate-900">
            {unscored ? '—' : clamped.toFixed(1)}
          </span>
          <span className="text-xs text-slate-400">/ 10 CVSS</span>
        </div>
      </div>

      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
          Highest CVSS base score
        </p>
        <div className="mt-2">
          {clamped === 0 && !hasFindings ? (
            <span className="inline-flex items-center rounded-md bg-green-50 px-2.5 py-1 text-sm font-semibold text-severity-low">
              None
            </span>
          ) : (
            <RiskCategoryBadge category={category} />
          )}
        </div>
        <p className="mt-3 max-w-[17rem] text-sm text-slate-500">
          {unscored
            ? 'These advisories publish no CVSS vector, so the rating comes from the advisory label.'
            : 'Industry-standard CVSS v3.1 / v4.0 base score (FIRST.org) of the most severe known vulnerability.'}
        </p>
        <p className="mt-2 font-mono text-[11px] text-slate-400">
          0.1–3.9 Low · 4.0–6.9 Medium · 7.0–8.9 High · 9.0–10 Critical
        </p>
      </div>
    </div>
  )
}
