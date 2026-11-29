import { useEffect, useMemo, useRef, useState } from 'react'
import cytoscape, { type Core, type ElementDefinition } from 'cytoscape'
import { Maximize, ZoomIn, ZoomOut } from 'lucide-react'
import type { Dependency, GraphData, GraphNode } from '../types/project'
import { LicenseLabel, SeverityBadge, StatusBadge } from './badges'

type View = 'all' | 'direct' | 'flagged'

const VIEWS: { id: View; label: string; hint: string }[] = [
  { id: 'all', label: 'Everything', hint: 'Direct and transitive dependencies' },
  { id: 'direct', label: 'Direct only', hint: 'Just what package.json declares' },
  { id: 'flagged', label: 'Vulnerable & outdated', hint: 'Flagged packages and what they pull in' },
]

// Canvas colours can't use CSS variables; these match the tokens in index.css.
const COLORS = {
  critical: '#dc2626',
  high: '#ea580c',
  moderate: '#d97706',
  low: '#16a34a',
  outdated: '#2563eb',
  root: '#0f172a',
  direct: '#64748b',
  transitive: '#cbd5e1',
  edge: '#e2e8f0',
  label: '#334155',
  selected: '#4338ca',
}

const OUTDATED = ['patch', 'minor', 'major']

function isFlagged(n: GraphNode): boolean {
  return n.vulnerable || OUTDATED.includes(n.updateType)
}

/** Narrow the graph to what the chosen view should show. */
function filterGraph(graph: GraphData, view: View): GraphData {
  if (view === 'all') return graph

  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const keep = new Set<string>(['__root__'])

  if (view === 'direct') {
    for (const n of graph.nodes) if (n.kind === 'direct') keep.add(n.id)
  } else {
    const flaggedDirect = graph.nodes.filter((n) => n.kind === 'direct' && isFlagged(n))
    for (const n of flaggedDirect) keep.add(n.id)
    for (const e of graph.edges) {
      if (keep.has(e.source) && e.source !== '__root__' && byId.has(e.target)) keep.add(e.target)
    }
  }

  return {
    ...graph,
    nodes: graph.nodes.filter((n) => keep.has(n.id)),
    edges: graph.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
  }
}

function toElements(graph: GraphData): ElementDefinition[] {
  const nodes: ElementDefinition[] = graph.nodes.map((n) => {
    const classes: string[] = [n.kind]
    if (n.vulnerable) classes.push(`vuln-${n.severity ?? 'low'}`)
    if (OUTDATED.includes(n.updateType)) classes.push(n.updateType === 'major' ? 'outdated-major' : 'outdated')
    return { data: { id: n.id, label: n.label }, classes: classes.join(' ') }
  })
  const edges: ElementDefinition[] = graph.edges.map((e, i) => ({
    data: { id: `e${i}`, source: e.source, target: e.target },
  }))
  return [...nodes, ...edges]
}

const STYLE: cytoscape.StylesheetJson = [
  {
    selector: 'node',
    style: {
      label: 'data(label)',
      'font-family': 'Inter, system-ui, sans-serif',
      'font-size': 10,
      color: COLORS.label,
      'text-valign': 'bottom',
      'text-margin-y': 4,
      'min-zoomed-font-size': 9,
      'background-color': COLORS.direct,
      width: 16,
      height: 16,
      'border-width': 0,
    },
  },
  {
    selector: 'node.root',
    style: {
      'background-color': COLORS.root,
      width: 30,
      height: 30,
      'font-size': 12,
      'font-weight': 600,
      color: COLORS.root,
      'min-zoomed-font-size': 0,
    },
  },
  {
    selector: 'node.transitive',
    style: { 'background-color': COLORS.transitive, width: 9, height: 9, 'min-zoomed-font-size': 11 },
  },
  { selector: 'node.vuln-critical', style: { 'background-color': COLORS.critical, width: 20, height: 20 } },
  { selector: 'node.vuln-high', style: { 'background-color': COLORS.high, width: 20, height: 20 } },
  { selector: 'node.vuln-moderate', style: { 'background-color': COLORS.moderate, width: 20, height: 20 } },
  { selector: 'node.vuln-low', style: { 'background-color': COLORS.low, width: 18, height: 18 } },
  { selector: 'node.outdated', style: { 'border-width': 3, 'border-color': COLORS.outdated } },
  { selector: 'node.outdated-major', style: { 'border-width': 5, 'border-color': COLORS.outdated } },
  {
    selector: 'edge',
    style: { width: 1, 'line-color': COLORS.edge, 'curve-style': 'haystack', opacity: 0.9 },
  },
  { selector: '.faded', style: { opacity: 0.12 } },
  {
    selector: 'node:selected',
    style: { 'underlay-color': COLORS.selected, 'underlay-opacity': 0.25, 'underlay-padding': 7 },
  },
]

function Dot({ className, ring }: { className: string; ring?: boolean }) {
  return (
    <span
      className={`inline-block h-3 w-3 rounded-full ${className} ${ring ? 'ring-2 ring-blue-600 ring-offset-1' : ''}`}
    />
  )
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-slate-500">
      <li className="flex items-center gap-1.5"><Dot className="bg-slate-900" /> Project</li>
      <li className="flex items-center gap-1.5"><Dot className="bg-slate-500" /> Direct dependency</li>
      <li className="flex items-center gap-1.5"><Dot className="bg-slate-300" /> Transitive dependency</li>
      <li className="flex items-center gap-1.5">
        <Dot className="bg-red-600" />
        <Dot className="bg-orange-600" />
        <Dot className="bg-amber-600" /> Vulnerable (by severity)
      </li>
      <li className="flex items-center gap-1.5"><Dot className="bg-slate-500" ring /> Outdated (thicker = major)</li>
    </ul>
  )
}

function NodeDetails({
  node,
  dependency,
  requiredBy,
  dependsOn,
  onSelect,
}: {
  node: GraphNode
  dependency: Dependency | undefined
  requiredBy: string[]
  dependsOn: string[]
  onSelect: (id: string) => void
}) {
  const isDirect = node.kind === 'direct'
  return (
    <div className="space-y-4 text-sm">
      <div>
        <p className="break-all font-mono text-base font-semibold text-slate-900">{node.label}</p>
        <p className="mt-0.5 text-xs text-slate-400">
          {node.kind === 'root'
            ? 'Your project'
            : isDirect
              ? `Direct dependency${node.dev ? ' (dev)' : ''}`
              : 'Transitive dependency — pulled in by another package'}
        </p>
      </div>

      {node.kind !== 'root' && (
        <dl className="space-y-2">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">{isDirect ? 'Version' : 'Declared range'}</dt>
            <dd className="font-mono text-slate-800">{node.version ?? '—'}</dd>
          </div>
          {isDirect && (
            <>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Latest</dt>
                <dd className="font-mono text-slate-800">{dependency?.latestVersion ?? '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Status</dt>
                <dd><StatusBadge status={node.updateType} /></dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">License</dt>
                <dd>
                  <LicenseLabel
                    license={dependency?.license ?? 'Unknown'}
                    status={node.licenseStatus}
                  />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Vulnerabilities</dt>
                <dd>
                  {node.severity ? (
                    <span className="inline-flex items-center gap-1.5">
                      <SeverityBadge severity={node.severity} />
                      {(dependency?.vulnerabilityCount ?? 0) > 1 && (
                        <span className="font-mono text-xs text-slate-400">×{dependency?.vulnerabilityCount}</span>
                      )}
                    </span>
                  ) : (
                    <span className="text-slate-400">None found</span>
                  )}
                </dd>
              </div>
            </>
          )}
        </dl>
      )}

      {!isDirect && node.kind === 'transitive' && (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
          Transitive packages aren&apos;t vulnerability-checked: without a lockfile their exact
          installed version isn&apos;t known.
        </p>
      )}

      {requiredBy.length > 0 && (
        <div>
          <p className="text-xs font-medium text-slate-500">Required by</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {requiredBy.map((id) => (
              <li key={id}>
                <button
                  onClick={() => onSelect(id)}
                  className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700 hover:bg-slate-200"
                >
                  {id === '__root__' ? 'project' : id}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {dependsOn.length > 0 && (
        <div>
          <p className="text-xs font-medium text-slate-500">
            Depends on <span className="text-slate-400">({dependsOn.length})</span>
          </p>
          <ul className="mt-1.5 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
            {dependsOn.map((id) => (
              <li key={id}>
                <button
                  onClick={() => onSelect(id)}
                  className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700 hover:bg-slate-200"
                >
                  {id}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

export function DependencyGraph({
  graph,
  dependencies,
}: {
  graph: GraphData
  dependencies: Dependency[]
}) {
  const [view, setView] = useState<View>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const cyRef = useRef<Core | null>(null)

  const visible = useMemo(() => filterGraph(graph, view), [graph, view])
  const elements = useMemo(() => toElements(visible), [visible])
  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph])
  const depByName = useMemo(() => new Map(dependencies.map((d) => [d.name, d])), [dependencies])

  const relations = useMemo(() => {
    const parents = new Map<string, string[]>()
    const children = new Map<string, string[]>()
    for (const e of graph.edges) {
      parents.set(e.target, [...(parents.get(e.target) ?? []), e.source])
      children.set(e.source, [...(children.get(e.source) ?? []), e.target])
    }
    return { parents, children }
  }, [graph])

  useEffect(() => {
    if (!containerRef.current) return
    const container = containerRef.current

    const cy = cytoscape({
      container,
      elements,
      style: STYLE,
      // Force-directed: each package's own dependencies cluster around it, so you can see
      // what pulled in what (a radial tree puts every transitive node on one outer ring).
      layout: {
        name: 'cose',
        animate: false,
        randomize: true,
        fit: true,
        padding: 30,
        nodeRepulsion: () => 9000,
        idealEdgeLength: () => 55,
        edgeElasticity: () => 80,
        gravity: 0.6,
        numIter: 1500,
        nodeDimensionsIncludeLabels: false,
      },
      minZoom: 0.15,
      maxZoom: 3,
      userZoomingEnabled: false, // plain scrolling must still scroll the page; see Ctrl+wheel below
      boxSelectionEnabled: false,
    })
    cyRef.current = cy
    // Dev-only hook so browser tests can locate nodes; compiled out of production builds.
    if (import.meta.env.DEV) (window as unknown as { __cy?: Core }).__cy = cy

    function highlight(id: string | null) {
      cy.elements().removeClass('faded')
      cy.nodes().unselect()
      if (id) {
        const node = cy.getElementById(id)
        if (node.nonempty()) {
          node.select()
          cy.elements().not(node.closedNeighborhood()).addClass('faded')
        }
      }
    }

    cy.on('tap', 'node', (evt) => {
      const id = evt.target.id() as string
      setSelectedId(id)
      highlight(id)
    })
    cy.on('tap', (evt) => {
      if (evt.target === cy) {
        setSelectedId(null)
        highlight(null)
      }
    })
    // Pointer cursor over nodes
    cy.on('mouseover', 'node', () => (container.style.cursor = 'pointer'))
    cy.on('mouseout', 'node', () => (container.style.cursor = 'default'))

    function onWheel(e: WheelEvent) {
      if (!(e.ctrlKey || e.metaKey)) return // let the page scroll normally
      e.preventDefault()
      const rect = container.getBoundingClientRect()
      cy.zoom({
        level: cy.zoom() * (e.deltaY < 0 ? 1.12 : 1 / 1.12),
        renderedPosition: { x: e.clientX - rect.left, y: e.clientY - rect.top },
      })
    }
    container.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      container.removeEventListener('wheel', onWheel)
      cy.destroy()
      cyRef.current = null
    }
  }, [elements])

  function selectNode(id: string) {
    const cy = cyRef.current
    setSelectedId(id)
    if (!cy) return
    const node = cy.getElementById(id)
    if (node.empty()) return // e.g. a node hidden by the current view
    cy.elements().removeClass('faded')
    cy.nodes().unselect()
    node.select()
    cy.elements().not(node.closedNeighborhood()).addClass('faded')
    cy.animate({ center: { eles: node }, duration: 250 })
  }

  function changeView(next: View) {
    setView(next)
    setSelectedId(null)
  }

  const selected = selectedId ? nodeById.get(selectedId) : undefined
  const flaggedCount = graph.nodes.filter((n) => n.kind === 'direct' && isFlagged(n)).length

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Dependency graph</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Click a package to see what it is and how it connects. Drag to pan, Ctrl + scroll to zoom.
          </p>
        </div>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Graph view">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              role="tab"
              aria-selected={v.id === view}
              title={v.hint}
              onClick={() => changeView(v.id)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                v.id === view
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
              }`}
            >
              {v.label}
              {v.id === 'flagged' && (
                <span className={v.id === view ? ' text-slate-300' : ' text-slate-400'}> {flaggedCount}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px]">
        <div className="relative">
          <div
            ref={containerRef}
            role="img"
            aria-label={`Dependency graph with ${graph.nodes.length} packages. The dependency table below lists the same direct dependencies.`}
            className="h-[520px] w-full"
          />
          <div className="absolute right-3 top-3 flex flex-col gap-1.5">
            {[
              { label: 'Zoom in', icon: ZoomIn, run: (cy: Core) => cy.zoom(cy.zoom() * 1.3) },
              { label: 'Zoom out', icon: ZoomOut, run: (cy: Core) => cy.zoom(cy.zoom() / 1.3) },
              { label: 'Fit to screen', icon: Maximize, run: (cy: Core) => cy.fit(undefined, 24) },
            ].map(({ label, icon: Icon, run }) => (
              <button
                key={label}
                aria-label={label}
                title={label}
                onClick={() => cyRef.current && run(cyRef.current)}
                className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 shadow-sm hover:text-slate-900"
              >
                <Icon className="h-4 w-4" strokeWidth={2} />
              </button>
            ))}
          </div>
        </div>

        <aside className="border-t border-slate-100 p-5 lg:border-l lg:border-t-0">
          {selected ? (
            <NodeDetails
              node={selected}
              dependency={depByName.get(selected.id)}
              requiredBy={relations.parents.get(selected.id) ?? []}
              dependsOn={relations.children.get(selected.id) ?? []}
              onSelect={selectNode}
            />
          ) : (
            <p className="text-sm text-slate-400">
              Select a package in the graph to see its version, status, license and what depends on it.
            </p>
          )}
        </aside>
      </div>

      <div className="space-y-2 border-t border-slate-100 px-5 py-3">
        <Legend />
        {graph.truncatedTransitive > 0 && (
          <p className="text-xs text-slate-400">
            Showing the {graph.nodes.filter((n) => n.kind === 'transitive').length} transitive packages
            behind your flagged dependencies first; {graph.truncatedTransitive} more are left out to
            keep the graph readable.
          </p>
        )}
      </div>
    </div>
  )
}
