import type {
  CvssDistribution,
  Dependency,
  GraphData,
  PriorityFix,
  ProjectDashboardData,
  Severity,
} from '../types/project'
import type { BackendSeverity, ScanDetail, ScanFinding } from '../types/scan'

/**
 * Maps a real backend ScanDetail (backend/app/main.py `serialize_scan`) onto the
 * dashboard's display shape.
 *
 * - New backend (scan.dependencies present): one row per dependency with its real
 *   latest version, update status (patch/minor/major) and license from the npm
 *   registry, plus the dependency graph.
 * - Older scans (no dependency list): only vulnerable packages can be shown, and the
 *   outdated / license stats stay `null` ("—") instead of being invented.
 *
 * Versions are the *minimum* the declared range allows (there is no lockfile), so
 * "outdated" means "the declared range starts behind the latest release".
 */

const SEVERITY_RANK: Record<BackendSeverity, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  UNKNOWN: 0,
}

function toFrontendSeverity(severity: string | null | undefined): Severity | null {
  switch ((severity ?? '').toUpperCase()) {
    case 'CRITICAL':
      return 'critical'
    case 'HIGH':
      return 'high'
    case 'MEDIUM':
      return 'moderate'
    case 'LOW':
      return 'low'
    default:
      return null
  }
}

// Scores are official CVSS base scores (0.0-10.0) computed by the backend from each
// advisory's CVSS v3.1 / v4.0 vector. Categories use the CVSS qualitative rating
// scale: 0.1-3.9 Low, 4.0-6.9 Medium, 7.0-8.9 High, 9.0-10.0 Critical.
function riskCategoryFor(score: number): ProjectDashboardData['project']['riskCategory'] {
  if (score >= 9) return 'Critical'
  if (score >= 7) return 'High'
  if (score >= 4) return 'Moderate'
  return 'Low'
}

const CATEGORY_FROM_SEVERITY: Record<BackendSeverity, ProjectDashboardData['project']['riskCategory']> = {
  CRITICAL: 'Critical',
  HIGH: 'High',
  MEDIUM: 'Moderate',
  LOW: 'Low',
  UNKNOWN: 'Low',
}

function cvssOf(f: ScanFinding): number | null {
  return typeof f.cvss_score === 'number' ? f.cvss_score : null
}

interface FindingSummary {
  count: number
  highest: BackendSeverity
  maxCvss: number | null
}

function summariseFindings(findings: ScanFinding[]): Map<string, FindingSummary> {
  const byPackage = new Map<string, FindingSummary>()
  for (const f of findings) {
    const current = byPackage.get(f.package)
    const cvss = cvssOf(f)
    if (!current) {
      byPackage.set(f.package, { count: 1, highest: f.severity, maxCvss: cvss })
    } else {
      current.count += 1
      if (SEVERITY_RANK[f.severity] > SEVERITY_RANK[current.highest]) current.highest = f.severity
      if (cvss !== null && (current.maxCvss === null || cvss > current.maxCvss)) current.maxCvss = cvss
    }
  }
  return byPackage
}

const UPDATE_ORDER: Record<string, number> = { major: 3, minor: 2, patch: 1, unknown: 0, 'up-to-date': 0 }

export function mapScanToDependencies(scan: ScanDetail): Dependency[] {
  const findings = summariseFindings(scan.findings)

  if (scan.dependencies && scan.dependencies.length > 0) {
    const seen = new Set<string>()
    const rows: Dependency[] = []
    for (const d of scan.dependencies) {
      const key = `${d.name}@${d.version ?? d.spec}`
      if (seen.has(key)) continue
      seen.add(key)
      const f = findings.get(d.name)
      rows.push({
        id: key,
        name: d.name,
        version: d.version ?? d.spec,
        latestVersion: d.latest_version,
        ecosystem: 'npm',
        status: d.update_type,
        vulnerabilityCount: f?.count ?? 0,
        highestSeverity: f ? toFrontendSeverity(f.highest) : null,
        license: d.license ?? 'Unknown',
        licenseStatus: d.license_status,
        riskScore: f?.maxCvss ?? 0,
        dev: d.dev,
      })
    }
    return rows.sort(
      (a, b) =>
        b.riskScore - a.riskScore ||
        (UPDATE_ORDER[b.status] ?? 0) - (UPDATE_ORDER[a.status] ?? 0) ||
        a.name.localeCompare(b.name),
    )
  }

  // Older scan: only packages with findings are known.
  const byKey = new Map<string, Dependency>()
  for (const finding of scan.findings) {
    const key = `${finding.package}@${finding.version}`
    const f = findings.get(finding.package)!
    byKey.set(key, {
      id: key,
      name: finding.package,
      version: finding.version,
      latestVersion: null,
      ecosystem: 'npm',
      status: 'unknown',
      vulnerabilityCount: f.count,
      highestSeverity: toFrontendSeverity(f.highest),
      license: 'Unknown',
      licenseStatus: 'unknown',
      riskScore: f.maxCvss ?? 0,
    })
  }
  return [...byKey.values()].sort((a, b) => b.riskScore - a.riskScore)
}

export function mapScanToPriorityFixes(scan: ScanDetail): PriorityFix[] {
  return [...scan.findings]
    .sort(
      (a, b) =>
        (cvssOf(b) ?? -1) - (cvssOf(a) ?? -1) ||
        SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity],
    )
    .slice(0, 3)
    .map((finding) => ({
      id: `${finding.package}-${finding.id}`,
      dependencyName: finding.package,
      reason:
        finding.fixed_versions.length > 0
          ? `${finding.summary} — fixed in ${finding.fixed_versions[0]}`
          : finding.summary,
      severity: toFrontendSeverity(finding.severity) ?? 'low',
      cvssScore: cvssOf(finding),
    }))
}

export function computeOverallRisk(scan: ScanDetail): {
  score: number
  category: ReturnType<typeof riskCategoryFor>
} {
  if (scan.findings.length === 0) {
    return { score: 0, category: 'Low' }
  }
  // Project score = highest CVSS base score among its known vulnerabilities.
  const scores = scan.findings.map(cvssOf).filter((s): s is number => s !== null)
  if (scores.length > 0) {
    const score = Math.max(...scores)
    return { score, category: riskCategoryFor(score) }
  }
  // No advisory had a CVSS vector: no number to show, fall back to the advisory label.
  const worst = scan.findings.reduce<BackendSeverity>(
    (w, f) => (SEVERITY_RANK[f.severity] > SEVERITY_RANK[w] ? f.severity : w),
    'UNKNOWN',
  )
  return { score: 0, category: CATEGORY_FROM_SEVERITY[worst] }
}

export function computeCvssDistribution(scan: ScanDetail): CvssDistribution {
  const dist: CvssDistribution = { critical: 0, high: 0, medium: 0, low: 0, unscored: 0 }
  for (const f of scan.findings) {
    const s = cvssOf(f)
    if (s === null || s === 0) dist.unscored += 1
    else if (s >= 9) dist.critical += 1
    else if (s >= 7) dist.high += 1
    else if (s >= 4) dist.medium += 1
    else dist.low += 1
  }
  return dist
}

function mapGraph(scan: ScanDetail, projectName: string): GraphData | null {
  const g = scan.graph
  if (!g || g.nodes.length === 0) return null
  return {
    nodes: g.nodes.map((n) => ({
      id: n.id,
      label: n.kind === 'root' ? projectName : n.label,
      kind: n.kind,
      version: n.version,
      dev: Boolean(n.dev),
      vulnerable: Boolean(n.vulnerable),
      severity: toFrontendSeverity(n.severity),
      updateType: n.update_type ?? 'unknown',
      licenseStatus: n.license_status ?? 'unknown',
    })),
    edges: g.edges,
    truncatedTransitive: g.truncated_transitive,
  }
}

/** Backend timestamps are UTC without a zone suffix; mark them as UTC. */
function toUtcIso(ts: string): string {
  return /[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : `${ts}Z`
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** Plain-language caveats so a blank/empty result is never mistaken for a clean bill of health. */
function buildNotes(scan: ScanDetail): string[] {
  const notes: string[] = []
  const errors = scan.errors ?? []
  const osvFailed = errors.filter((e) => e.error.startsWith('OSV query failed')).length
  const unresolved = errors.filter((e) => e.error.startsWith('Version could not be resolved')).length

  if (osvFailed > 0) {
    notes.push(
      `The vulnerability lookup (OSV.dev) failed for ${plural(osvFailed, 'package')}, so their vulnerabilities are not shown. Check the internet connection and scan again.`,
    )
  }
  if (unresolved > 0) {
    notes.push(
      `${plural(unresolved, 'package')} use a version like "*" or a git URL, so no vulnerability check was possible.`,
    )
  }
  if (scan.enriched && (scan.registry_failed ?? 0) > 0) {
    notes.push(
      `${plural(scan.registry_failed ?? 0, 'package')} could not be checked against the npm registry (git/URL dependency or lookup error); their status shows "Not checked".`,
    )
  }
  return notes
}

export function mapScanToDashboard(
  projectId: string,
  projectName: string,
  projectDescription: string | undefined,
  scan: ScanDetail,
  priorScanHistory: ProjectDashboardData['scanHistory'],
): ProjectDashboardData {
  const { score, category } = computeOverallRisk(scan)
  const dependencies = mapScanToDependencies(scan)
  const priorityFixes = mapScanToPriorityFixes(scan)

  // Only keep points that have a CVSS score (0-10) and an exact scan timestamp; older
  // test points (0-100 scale, or date-only) can't be placed on the timeline accurately.
  const cvssHistory = priorScanHistory
    .filter((p) => p.riskScore <= 10 && p.date.length > 10)
    .map((p, i) => ({ ...p, scanNumber: i + 1 }))
  const nextScanNumber = cvssHistory.length + 1
  const scanHistory = [
    ...cvssHistory,
    { scanNumber: nextScanNumber, date: toUtcIso(scan.created_at), riskScore: score },
  ]

  // If the registry was unreachable for every package, "0 outdated" would be a false
  // claim — report "not available" instead.
  const registryUsable =
    Boolean(scan.enriched) && (scan.registry_failed ?? 0) < Math.max(scan.total_deps, 1)

  return {
    project: {
      id: projectId,
      name: projectName,
      description: projectDescription,
      riskScore: score,
      riskCategory: category,
      lastScanAt: scan.created_at,
    },
    summary: {
      totalDependencies: scan.total_deps,
      vulnerableDependencies: scan.vulnerable_deps,
      criticalCount: scan.severity_counts.critical,
      highCount: scan.severity_counts.high,
      outdatedCount: registryUsable ? (scan.outdated_deps ?? 0) : null,
      licenseWarnings: registryUsable ? (scan.license_warnings ?? 0) : null,
    },
    priorityFixes,
    dependencies,
    scanHistory,
    cvssDistribution: computeCvssDistribution(scan),
    graph: mapGraph(scan, projectName),
    notes: buildNotes(scan),
  }
}
