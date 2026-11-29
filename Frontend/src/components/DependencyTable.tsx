import { useState } from 'react'
import type { Dependency } from '../types/project'
import { LicenseLabel, SeverityBadge, StatusBadge } from './badges'

type Filter = 'all' | 'vulnerable' | 'outdated' | 'license'

const OUTDATED = ['patch', 'minor', 'major']

const FILTERS: { id: Filter; label: string; test: (d: Dependency) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'vulnerable', label: 'Vulnerable', test: (d) => d.vulnerabilityCount > 0 },
  { id: 'outdated', label: 'Outdated', test: (d) => OUTDATED.includes(d.status) },
  { id: 'license', label: 'License review', test: (d) => d.licenseStatus !== 'allowed' },
]

export function DependencyTable({ dependencies }: { dependencies: Dependency[] }) {
  const [filter, setFilter] = useState<Filter>('all')
  const active = FILTERS.find((f) => f.id === filter) ?? FILTERS[0]
  const visible = dependencies.filter(active.test)

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Filter dependencies">
        {FILTERS.map((f) => {
          const count = dependencies.filter(f.test).length
          const selected = f.id === filter
          return (
            <button
              key={f.id}
              role="tab"
              aria-selected={selected}
              onClick={() => setFilter(f.id)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                selected
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
              }`}
            >
              {f.label} <span className={selected ? 'text-slate-300' : 'text-slate-400'}>{count}</span>
            </button>
          )
        })}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead>
            <tr className="text-left text-xs font-medium uppercase tracking-wide text-slate-400">
              <th className="px-4 py-3">Package</th>
              <th className="px-4 py-3">Version</th>
              <th className="px-4 py-3">Latest</th>
              <th className="px-4 py-3">Vulnerabilities</th>
              <th className="px-4 py-3">License</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3" title="Highest CVSS base score among the package's known vulnerabilities">CVSS</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visible.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-400">
                  Nothing matches this filter.
                </td>
              </tr>
            )}
            {visible.map((dep) => (
              <tr key={dep.id} className="hover:bg-slate-50">
                <td className="px-4 py-3">
                  <span className="font-mono font-medium text-slate-900">{dep.name}</span>
                  <span className="ml-2 text-xs text-slate-400">
                    {dep.ecosystem}
                    {dep.dev ? ' · dev' : ''}
                  </span>
                </td>
                <td className="px-4 py-3 font-mono text-slate-600">{dep.version}</td>
                <td className="px-4 py-3 font-mono text-slate-600">
                  {dep.latestVersion ?? <span className="text-slate-400">—</span>}
                </td>
                <td className="px-4 py-3">
                  {dep.highestSeverity ? (
                    <span className="inline-flex items-center gap-1.5">
                      <SeverityBadge severity={dep.highestSeverity} />
                      {dep.vulnerabilityCount > 1 && (
                        <span className="font-mono text-xs text-slate-400">×{dep.vulnerabilityCount}</span>
                      )}
                    </span>
                  ) : dep.vulnerabilityCount > 0 ? (
                    <span className="text-slate-400">Unrated ({dep.vulnerabilityCount})</span>
                  ) : (
                    <span className="text-slate-400">None</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <LicenseLabel license={dep.license} status={dep.licenseStatus} />
                </td>
                <td className="px-4 py-3">
                  <StatusBadge status={dep.status} />
                </td>
                <td className="px-4 py-3 font-mono text-slate-600">
                  {dep.riskScore > 0 ? dep.riskScore.toFixed(1) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
