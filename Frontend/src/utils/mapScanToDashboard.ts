import type {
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

// Local heuristic only — the backend has no risk-scoring engine yet. Categories
// follow the project brief (0-24 Low, 25-49 Moderate, 50-74 High, 75-100 Critical).
const SEVERITY_POINTS: Record<BackendSeverity, number> = {
  CRITICAL: 90,
  HIGH: 70,
  MEDIUM: 45,
  LOW: 20,
  UNKNOWN: 10,
}

function riskCategoryFor(score: number): ProjectDashboardData['project']['riskCategory'] {
  if (score >= 75) return 'Critical'
  if (score >= 50) return 'High'
  if (score >= 25) return 'Moderate'
  return 'Low'
}

interface FindingSummary {
  count: number
  highest: BackendSeverity
}

function summariseFindings(findings: ScanFinding[]): Map<string, FindingSummary> {
  const byPackage = new Map<string, FindingSummary>()
  for (const f of findings) {
    const current = byPackage.get(f.package)
    if (!current) {
      byPackage.set(f.package, { count: 1, highest: f.severity })
    } else {
      current.count += 1
      if (SEVERITY_RANK[f.severity] > SEVERITY_RANK[current.highest]) current.highest = f.severity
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
        riskScore: f ? SEVERITY_POINTS[f.highest] : 0,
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
      riskScore: SEVERITY_POINTS[f.highest],
    })
  }
  return [...byKey.values()].sort((a, b) => b.riskScore - a.riskScore)
}

export function mapScanToPriorityFixes(scan: ScanDetail): PriorityFix[] {
  return [...scan.findings]
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
    .slice(0, 3)
    .map((finding) => ({
      id: `${finding.package}-${finding.id}`,
      dependencyName: finding.package,
      reason:
        finding.fixed_versions.length > 0
          ? `${finding.summary} — fixed in ${finding.fixed_versions[0]}`
          : finding.summary,
      severity: toFrontendSeverity(finding.severity) ?? 'low',
    }))
}

export function computeOverallRisk(scan: ScanDetail): {
  score: number
  category: ReturnType<typeof riskCategoryFor>
} {
  if (scan.findings.length === 0) {
    return { score: 0, category: 'Low' }
  }
  const points = scan.findings.map((f) => SEVERITY_POINTS[f.severity])
  const score = Math.round(points.reduce((sum, p) => sum + p, 0) / points.length)
  return { score, category: riskCategoryFor(score) }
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

  const nextScanNumber = priorScanHistory.length + 1
  const scanHistory = [
    ...priorScanHistory,
    { scanNumber: nextScanNumber, date: scan.created_at.slice(0, 10), riskScore: score },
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
    graph: mapGraph(scan, projectName),
    notes: buildNotes(scan),
  }
}
