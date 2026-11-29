import type { PriorityFix } from '../types/project'
import { SeverityBadge } from './badges'

export function PriorityFixList({
  fixes,
  upgrades = {},
  onUpgrade,
  busyPackage = null,
}: {
  fixes: PriorityFix[]
  /** package name -> latest version available on npm */
  upgrades?: Record<string, string>
  /** Upgrades the package in the project's dependency file and rescans. */
  onUpgrade?: (name: string, version: string) => void
  busyPackage?: string | null
}) {
  if (fixes.length === 0) {
    return <p className="text-sm text-slate-400">No priority fixes — nice work.</p>
  }

  return (
    <ol className="space-y-3">
      {fixes.map((fix, index) => {
        const latest = upgrades[fix.dependencyName]
        const firstForPackage = fixes.findIndex((f) => f.dependencyName === fix.dependencyName) === index
        return (
        <li key={fix.id} className="flex items-start gap-3">
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 font-mono text-[11px] font-medium text-slate-500">
            {index + 1}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-mono text-sm font-medium text-slate-900">
                {fix.dependencyName}
              </span>
              <SeverityBadge severity={fix.severity} />
              {typeof fix.cvssScore === 'number' && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                  CVSS {fix.cvssScore.toFixed(1)}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-sm text-slate-500">{fix.reason}</p>
            {onUpgrade && latest && firstForPackage && (
              <button
                onClick={() => onUpgrade(fix.dependencyName, latest)}
                disabled={busyPackage !== null}
                className="mt-1.5 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busyPackage === fix.dependencyName
                  ? 'Upgrading & rescanning…'
                  : `Upgrade to ${latest} & rescan`}
              </button>
            )}
          </div>
        </li>
        )
      })}
    </ol>
  )
}
