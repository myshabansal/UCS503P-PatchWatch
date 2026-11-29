import type { CvssDistribution, Dependency, ScanHistoryPoint } from '../types/project'

// Hand-rolled SVG keeps this dependency-free.
// Top: how many findings fall in each CVSS rating band (this scan).
// Bottom: highest CVSS score per scan, on the 0-10 CVSS scale with its band thresholds.

const BANDS: { key: keyof CvssDistribution; label: string; color: string }[] = [
  { key: 'critical', label: 'Critical 9.0–10', color: '#dc2626' },
  { key: 'high', label: 'High 7.0–8.9', color: '#ea580c' },
  { key: 'medium', label: 'Medium 4.0–6.9', color: '#d97706' },
  { key: 'low', label: 'Low 0.1–3.9', color: '#16a34a' },
  { key: 'unscored', label: 'No CVSS vector', color: '#94a3b8' },
]

function DistributionBars({ distribution }: { distribution: CvssDistribution }) {
  const max = Math.max(1, ...BANDS.map((b) => distribution[b.key]))
  const total = BANDS.reduce((s, b) => s + distribution[b.key], 0)
  if (total === 0) {
    return <p className="text-sm text-slate-400">No known vulnerabilities in this scan.</p>
  }
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-slate-500">
        Vulnerabilities by CVSS rating <span className="text-slate-400">({total} total)</span>
      </p>
      {BANDS.map((b) => {
        const n = distribution[b.key]
        if (b.key === 'unscored' && n === 0) return null
        return (
          <div key={b.key} className="flex items-center gap-2 text-xs">
            <span className="w-28 shrink-0 text-slate-500">{b.label}</span>
            <div className="h-3 flex-1 rounded bg-slate-100">
              <div
                className="h-3 rounded"
                style={{ width: `${(n / max) * 100}%`, backgroundColor: b.color, minWidth: n ? 4 : 0 }}
              />
            </div>
            <span className="w-6 text-right font-mono text-slate-700">{n}</span>
          </div>
        )
      })}
    </div>
  )
}

function bandColor(score: number): string {
  if (score >= 9) return '#dc2626'
  if (score >= 7) return '#ea580c'
  if (score >= 4) return '#d97706'
  return '#16a34a'
}

/** Highest CVSS score of each vulnerable package, as a bar chart on the 0-10 scale. */
function PackageCvssChart({ dependencies }: { dependencies: Dependency[] }) {
  const scored = dependencies
    .filter((d) => d.riskScore > 0)
    .sort((a, b) => b.riskScore - a.riskScore)
  if (scored.length === 0) return null
  const shown = scored.slice(0, 10)
  const rowH = 22
  const labelW = 130
  const width = 480
  const right = 34
  const top = 4
  const axisH = 16
  const height = top + shown.length * rowH + axisH
  const plotW = width - labelW - right
  const x = (v: number) => labelW + (Math.min(v, 10) / 10) * plotW

  return (
    <div>
      <p className="text-xs font-medium text-slate-500">
        CVSS score by package{' '}
        <span className="text-slate-400">
          (highest per package{scored.length > shown.length ? `, top ${shown.length} of ${scored.length}` : ''})
        </span>
      </p>
      <svg viewBox={`0 0 ${width} ${height}`} className="mt-1 w-full">
        {[0, 2, 4, 6, 8, 10].map((v) => (
          <g key={v}>
            <line x1={x(v)} y1={top} x2={x(v)} y2={height - axisH} stroke="#f1f5f9" />
            <text x={x(v)} y={height - 4} textAnchor="middle" className="fill-slate-400 text-[9px]">
              {v}
            </text>
          </g>
        ))}
        {[4, 7, 9].map((v) => (
          <line
            key={`t${v}`}
            x1={x(v)}
            y1={top}
            x2={x(v)}
            y2={height - axisH}
            stroke={bandColor(v)}
            strokeOpacity="0.35"
            strokeDasharray="3 3"
          />
        ))}
        {shown.map((d, i) => {
          const cy = top + i * rowH + rowH / 2
          return (
            <g key={d.id}>
              <text x={labelW - 8} y={cy + 3} textAnchor="end" className="fill-slate-600 font-mono text-[10px]">
                {d.name.length > 20 ? `${d.name.slice(0, 19)}…` : d.name}
              </text>
              <rect x={labelW} y={cy - 7} width={x(d.riskScore) - labelW} height={14} rx={3} fill={bandColor(d.riskScore)} />
              <text x={x(d.riskScore) + 4} y={cy + 3} className="fill-slate-700 font-mono text-[10px] font-semibold">
                {d.riskScore.toFixed(1)}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

/** Splits a saved point's date into a day and (if saved) a local time.
 *  Older points only stored "YYYY-MM-DD"; newer ones store a full UTC timestamp. */
function parseScanDate(date: string): { dayKey: string; day: string; time: string | null } {
  const dateOnly = date.length <= 10
  const d = dateOnly ? new Date(`${date}T00:00:00`) : new Date(date)
  if (Number.isNaN(d.getTime())) return { dayKey: date, day: date, time: null }
  const dayKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
  const day = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  const time = dateOnly ? null : d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return { dayKey, day, time }
}

/** x-axis labels: the date appears only when it changes; scans on the same day are
 *  told apart by scan number and time. */
function buildLabels(history: ScanHistoryPoint[]) {
  const parsed = history.map((p) => parseScanDate(p.date))
  const sameDay = parsed.every((p) => p.dayKey === parsed[0]?.dayKey)
  const labels = parsed.map((p, i) => {
    const dayChanged = i === 0 || p.dayKey !== parsed[i - 1].dayKey
    const sub = [!sameDay && dayChanged ? p.day.replace(/\s\d{4}$/, '') : null, p.time]
      .filter(Boolean)
      .join(' ')
    return { main: `#${history[i].scanNumber}`, sub }
  })
  return { labels, caption: sameDay && parsed[0] ? `All scans on ${parsed[0].day}` : null }
}

function TrendLine({ history }: { history: ScanHistoryPoint[] }) {
  const width = 480
  const height = 160
  const left = 28
  const right = 12
  const top = 20
  const bottom = 32
  const inset = 44 // keeps the first/last point's labels inside the chart
  const plotH = height - top - bottom
  const y = (score: number) => top + plotH - (Math.min(score, 10) / 10) * plotH

  const points = history.map((point, index) => {
    const x =
      history.length === 1
        ? (left + width - right) / 2
        : left + inset + (index / (history.length - 1)) * (width - left - right - inset * 2)
    return { x, y: y(point.riskScore), point }
  })
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
  const { labels, caption } = buildLabels(history)
  // With many scans, label every n-th point (always the first and last) so text never overlaps.
  const spacing = points.length > 1 ? points[1].x - points[0].x : Infinity
  const every = Math.max(1, Math.ceil(56 / spacing))
  const showLabel = (i: number) => i === 0 || i === points.length - 1 || i % every === 0
  const thresholds = [
    { v: 9, color: '#dc2626' },
    { v: 7, color: '#ea580c' },
    { v: 4, color: '#d97706' },
  ]

  return (
    <div>
      <p className="text-xs font-medium text-slate-500">Highest CVSS per scan</p>
      <svg viewBox={`0 0 ${width} ${height}`} className="mt-1 w-full">
        {[0, 2, 4, 6, 8, 10].map((v) => (
          <text key={v} x={left - 6} y={y(v) + 3} textAnchor="end" className="fill-slate-400 text-[9px]">
            {v}
          </text>
        ))}
        <line x1={left} y1={y(0)} x2={width - right} y2={y(0)} stroke="#e2e8f0" />
        {thresholds.map((t) => (
          <line
            key={t.v}
            x1={left}
            y1={y(t.v)}
            x2={width - right}
            y2={y(t.v)}
            stroke={t.color}
            strokeOpacity="0.35"
            strokeDasharray="4 4"
          />
        ))}
        {points.length > 1 && (
          <path d={path} fill="none" stroke="#4338ca" strokeWidth="2" strokeLinecap="round" />
        )}
        {points.map(({ x, y: py, point }, i) => (
          <g key={point.scanNumber}>
            <circle cx={x} cy={py} r="4" fill="#4338ca" />
            <text x={x} y={py - 8} textAnchor="middle" className="fill-slate-700 text-[10px] font-semibold">
              {point.riskScore.toFixed(1)}
            </text>
            {showLabel(i) && (
              <>
                <text x={x} y={height - 17} textAnchor="middle" className="fill-slate-500 text-[9px] font-semibold">
                  {labels[i].main}
                </text>
                <text x={x} y={height - 6} textAnchor="middle" className="fill-slate-400 text-[8px]">
                  {labels[i].sub}
                </text>
              </>
            )}
          </g>
        ))}
      </svg>
      {caption && <p className="text-center text-[11px] text-slate-500">{caption}</p>}
      {history.length === 1 && (
        <p className="text-[11px] text-slate-400">
          One scan so far — apply a fix (Upgrade &amp; rescan under Priority fixes) to see the line move.
        </p>
      )}
    </div>
  )
}

export function RiskHistoryChart({
  history,
  distribution,
  dependencies = [],
}: {
  history: ScanHistoryPoint[]
  distribution?: CvssDistribution
  dependencies?: Dependency[]
}) {
  if (history.length === 0 && !distribution) {
    return <p className="text-sm text-slate-400">No scans yet.</p>
  }
  return (
    <div className="space-y-5">
      {distribution && <DistributionBars distribution={distribution} />}
      <PackageCvssChart dependencies={dependencies} />
      {history.length > 0 && <TrendLine history={history} />}
    </div>
  )
}
