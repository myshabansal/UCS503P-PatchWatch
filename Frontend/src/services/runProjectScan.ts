import { fetchProjectDashboard, getPriorScanHistory, saveLastUploadedFile, saveScannedDashboard } from './mockData'
import { uploadScan } from './scanApi'
import { mapScanToDashboard } from '../utils/mapScanToDashboard'
import type { ProjectDashboardData } from '../types/project'

/**
 * Scans a dependency file for a project (real backend + OSV.dev call), saves the
 * resulting dashboard, and remembers the file so the project can be rescanned
 * later without uploading it again.
 */
export async function runProjectScan(projectId: string, file: File): Promise<ProjectDashboardData> {
  const content = await file.text()
  const scan = await uploadScan(file)
  const priorHistory = getPriorScanHistory(projectId)
  // Look the project up so the dashboard (and graph centre node) carry its real name.
  const current = await fetchProjectDashboard(projectId)
    .then((d) => d.project)
    .catch(() => null)
  const dashboard = mapScanToDashboard(
    projectId,
    current?.name ?? file.name,
    current?.description,
    scan,
    priorHistory,
  )
  await saveScannedDashboard(projectId, dashboard)
  saveLastUploadedFile(projectId, file.name, content)
  return dashboard
}
