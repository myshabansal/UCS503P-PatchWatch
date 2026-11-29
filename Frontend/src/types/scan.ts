// Mirrors the backend's actual response shapes (backend/app/main.py `serialize_scan`).
// Backend severities are UPPERCASE strings; the backend currently only scans
// package.json (npm).

export type BackendSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN'
export type UpdateType = 'up-to-date' | 'patch' | 'minor' | 'major' | 'unknown'
export type LicenseState = 'allowed' | 'review' | 'unknown'

export interface ScanFinding {
  package: string
  version: string
  id: string
  summary: string
  severity: BackendSeverity
  fixed_versions: string[]
  aliases: string[]
}

export interface ScanError {
  package: string
  error: string
}

/** One direct dependency with its npm-registry health data (vulnerable or not). */
export interface ScanDependency {
  name: string
  spec: string
  version: string | null
  dev: boolean
  latest_version: string | null
  update_type: UpdateType
  license: string | null
  license_status: LicenseState
  registry_error: string | null
}

export interface ScanGraphNode {
  id: string
  label: string
  kind: 'root' | 'direct' | 'transitive'
  version: string | null
  dev?: boolean
  vulnerable?: boolean
  /** lowercase, e.g. "critical" | "high" | "medium" | "low" */
  severity?: string | null
  update_type?: UpdateType
  license_status?: LicenseState
}

export interface ScanGraph {
  nodes: ScanGraphNode[]
  edges: { source: string; target: string }[]
  /** Transitive packages left out to keep the graph readable. */
  truncated_transitive: number
}

export interface SeverityCounts {
  critical: number
  high: number
  medium: number
  low: number
}

export interface ScanSummary {
  id: number
  filename: string
  created_at: string
  total_deps: number
  skipped_deps: number
  vulnerable_deps: number
  severity_counts: SeverityCounts
  // Present on scans made after dependency-health data was added to the backend.
  enriched?: boolean
  outdated_deps?: number
  license_warnings?: number
  registry_failed?: number
}

export interface ScanDetail extends ScanSummary {
  findings: ScanFinding[]
  dependencies?: ScanDependency[]
  graph?: ScanGraph | null
  errors?: ScanError[]
}
