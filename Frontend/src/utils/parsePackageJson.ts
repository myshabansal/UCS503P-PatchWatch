export interface ParsedDependency {
  name: string
  declaredVersion: string
}

/**
 * Client-side preview only — reads the file in the browser just to show
 * "found N dependencies" before it's uploaded. The real parsing (and version
 * resolution) happens on the backend (app/services/parser.py) when the file
 * is actually submitted to POST /scan.
 *
 * Any .json file is accepted, as long as its *content* is shaped like npm's
 * package.json ({"dependencies": {...}, "devDependencies": {...}}) — the
 * filename itself doesn't matter. package-lock.json and requirements.txt
 * aren't supported yet (the backend's scanner doesn't parse those shapes).
 */
export async function previewPackageJson(file: File): Promise<ParsedDependency[]> {
  if (!file.name.toLowerCase().endsWith('.json')) {
    throw new Error('PatchWatch currently only scans .json files.')
  }

  const text = await file.text()
  let json: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('That file is not valid JSON.')
  }

  const combined = { ...json.dependencies, ...json.devDependencies }
  return Object.entries(combined).map(([name, declaredVersion]) => ({ name, declaredVersion }))
}
