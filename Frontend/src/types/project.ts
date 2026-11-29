export type Severity = 'critical' | 'high' | 'moderate' | 'low'
export type RiskCategory = 'Low' | 'Moderate' | 'High' | 'Critical'
export type DependencyStatus = 'up-to-date' | 'patch' | 'minor' | 'major' | 'unknown'
export type LicenseStatus = 'allowed' | 'review' | 'unknown'

export interface Project {
  id: string
  name: string
  description?: string
  riskScore: number
  riskCategory: RiskCategory
  lastScanAt: string | null
}

export interface Dependency {
  id: string
  name: string
  version: string
  latestVersion: string | null
  ecosystem: 'npm' | 'pypi'
  status: DependencyStatus
  vulnerabilityCount: number
  highestSeverity: Severity | null
  license: string
  licenseStatus: LicenseStatus
  riskScore: number
  dev?: boolean
}

export interface PriorityFix {
  id: string
  dependencyName: string
  reason: string
  severity: Severity
  /** CVSS base score of this finding, if the advisory has one. */
  cvssScore?: number | null
}

export interface ScanHistoryPoint {
  scanNumber: number
  date: string
  /** Highest CVSS base score (0.0-10.0) in that scan. */
  riskScore: number
}

/** How many findings fall in each CVSS qualitative rating band. */
export interface CvssDistribution {
  critical: number
  high: number
  medium: number
  low: number
  /** Findings whose advisory has no CVSS vector. */
  unscored: number
}

export interface GraphNode {
  id: string
  label: string
  kind: 'root' | 'direct' | 'transitive'
  /** Resolved version for direct deps, declared range (e.g. "^1.2.0") for transitive ones. */
  version: string | null
  dev: boolean
  vulnerable: boolean
  severity: Severity | null
  updateType: DependencyStatus
  licenseStatus: LicenseStatus
}

export interface GraphEdge {
  source: string
  target: string
}

export interface GraphData {
  nodes: GraphNode[]
  edges: GraphEdge[]
  truncatedTransitive: number
}

export interface ProjectDashboardData {
  project: Project
  summary: {
    totalDependencies: number
    vulnerableDependencies: number
    criticalCount: number
    highCount: number
    // null = not available for this scan (older scan, or the registry was unreachable)
    // rather than a fabricated 0.
    outdatedCount: number | null
    licenseWarnings: number | null
  }
  priorityFixes: PriorityFix[]
  dependencies: Dependency[]
  scanHistory: ScanHistoryPoint[]
  /** Absent on scans saved before CVSS scores existed. */
  cvssDistribution?: CvssDistribution
  /** Absent on scans saved before the graph existed. */
  graph?: GraphData | null
  /** Plain-language caveats about this scan (failed lookups etc.), shown on the dashboard. */
  notes?: string[]
}
