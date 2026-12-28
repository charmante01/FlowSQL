/** Framework-independent FlowSQL v2.0 Studio controller: 11 nodes, multi-scenario, lenses, minimap, lineage, diff, Command Palette, Chart Studio modal, and full export/sharing suite. */
import type {
  AggMetric,
  Config,
  Execution,
  FilterRule,
  JoinKeyPair,
  Kind,
  Plot,
  Results,
  Row,
  SelectCol,
  Session,
  Step,
  Tables,
} from './core.ts'
import {
  connect,
  inferAxes,
  isNumber,
  need,
  normalizeAggGroups,
  normalizeAggMetrics,
  normalizeFilterRules,
  normalizeJoinKeys,
  resolveChart,
  schemas,
  selfLabel,
} from './core.ts'
import type { Scenario } from './demo.ts'
import { getScenario, labels, scenarios } from './demo.ts'
import type { PipelineSnapshot } from './diff.ts'
import { captureSnapshot, compareSnapshot } from './diff.ts'
import {
  exportDbtProject,
  exportFriendlySQL,
  exportMarkdownAudit,
  exportPythonPolars,
  rowsToJSON,
  rowsToSafeCSV,
} from './exports.ts'
import { autoLayout } from './layout.ts'
import type { ColumnTrace } from './lineage.ts'
import { traceColumnLineage } from './lineage.ts'
import {
  clearWorkspaceStorage,
  decodeShareHash,
  encodeShareHash,
  hasCustomSQL,
  loadPrefs,
  loadWorkspaceFromStorage,
  savePrefs,
  saveWorkspaceToStorage,
  serializePipeline,
  validatePipelinePayload,
} from './share.ts'
import { anchor, card, cardSize, fullNodeMenu, palette, renderMinimap, spline, visibleSteps, wires } from './canvas.ts'
import type { Tab } from './inspector.ts'
import { drawer } from './inspector.ts'
import type { CanvasLens, ChartExporter, ChartHost, ThemeMode } from './view.ts'
import { button, download, esc, exportChart, icon, opts, safeCoord, switcher } from './view.ts'

type ExportMode = 'sql' | 'dbt' | 'python' | 'markdown' | 'json'

export function mountStudio(
  app: HTMLElement,
  execute: Execution,
  drawChart: ChartHost,
  portable = false,
  customChartExporter?: ChartExporter,
) {
  const $ = (selector: string) => app.querySelector(selector) as HTMLElement
  const stage = $('.stage')
  const world = $('.world')
  const panel = $('.drawer')
  const pop = $('#popover')
  const modal = $('#modal')
  const file = $('#upload') as HTMLInputElement
  const importJsonInput = $('#import-json') as HTMLInputElement | null

  const prefs = loadPrefs()
  let theme: ThemeMode = prefs.theme
  let lens: CanvasLens = prefs.lens
  let showMinimap = prefs.minimap
  let activeScenario: Scenario = getScenario('revenue')
  let projectTitle = activeScenario.title
  let graph: Step[] = activeScenario.steps()
  let tables: Tables = activeScenario.tables()
  let selected = activeScenario.defaultSelected
  let tab: Tab = 'Preview'
  let fold = !!activeScenario.fold
  let showConfig = false
  let page = 0
  let pageTotal = 0
  let rows: Row[] = []
  let gridSearch = ''
  let gridSortCol = ''
  let gridSortDir: 'ASC' | 'DESC' = 'ASC'
  let results: Results = {}
  let session: Session | undefined
  let baseline: PipelineSnapshot | null = null
  let trace: ColumnTrace | null = null
  let explainCache: Record<string, string> = {}

  let tx = 0
  let ty = 0
  let zoom = 1
  let busy = false
  let generation = 0
  let timer = 0
  let searchTimer = 0
  let toastTimer = 0
  let disposers: (() => void)[] = []
  let studioChartDisposer: (() => void) | null = null
  let counter = 0
  let replaceId = ''
  let disposed = false
  let exportMode: ExportMode = 'sql'
  let dbtFileIndex = 0
  let studioNodeId = ''
  let studioExportBg: ThemeMode | 'transparent' = theme
  let running = false
  let size = prefs.drawerSize ?? Math.min(360, Math.max(245, innerHeight * 0.42))
  let history: Step[][] = []
  let future: Step[][] = []
  let lastTriggerEl: HTMLElement | null = null
  let pendingSharedSQLRun = false

  const previous = () => JSON.parse(JSON.stringify(graph)) as Step[]
  const active = () => graph.find(s => s.id === selected)
  const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
  const canvasSteps = () => visibleSteps(graph, fold, activeScenario)
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
  const abort = new AbortController()
  const signal = abort.signal
  const raf = (fn: () => void) =>
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 0)

  function applyTheme(next: ThemeMode) {
    theme = next
    if (typeof document !== 'undefined' && document.documentElement?.dataset) {
      document.documentElement.dataset.theme = theme
    }
    const btn = $('[data-act="theme-toggle"]')
    if (btn) btn.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon', 16)
    savePrefs({ theme })
  }

  function applyLens(next: CanvasLens) {
    lens = next
    app.querySelectorAll<HTMLElement>('.lens-btn').forEach(b => {
      const on = b.dataset.act === 'lens:' + lens
      b.classList.toggle('on', on)
      b.setAttribute('aria-checked', String(on))
    })
    savePrefs({ lens })
    renderGraph()
  }

  function notice(text: string) {
    const n = $('#notice')
    if (!n) return
    n.textContent = text
    n.hidden = false
    clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => {
      n.hidden = true
    }, 3900)
  }

  function persistWorkspace() {
    saveWorkspaceToStorage(serializePipeline(projectTitle, graph, tables, activeScenario.id))
  }

  function saveHistory(snapshot = previous()) {
    history.push(snapshot)
    if (history.length > 50) history.shift()
    future = []
  }

  function updateMinimap() {
    const host = $('#minimap')
    if (!host) return
    host.hidden = !showMinimap || !canvasSteps().length
    if (host.hidden) return
    host.innerHTML = renderMinimap(
      graph,
      results,
      selected,
      fold,
      { tx, ty, zoom, w: stage.clientWidth || 1200, h: stage.clientHeight || 500 },
      activeScenario,
    )
  }

  function transform() {
    world.style.transform = 'translate(' + safeCoord(tx) + 'px,' + safeCoord(ty) + 'px) scale(' + zoom + ')'
    const unit = 20 * zoom
    stage.style.backgroundSize = unit + 'px ' + unit + 'px'
    stage.style.backgroundPosition = safeCoord(tx) + 'px ' + safeCoord(ty) + 'px'
    const pct = $('#percent')
    if (pct) pct.textContent = Math.round(zoom * 100) + '%'
    updateMinimap()
  }

  function fit() {
    const nodes = canvasSteps()
    if (!nodes.length) {
      tx = 20
      ty = 80
      zoom = 1
      transform()
      return
    }
    const xmin = Math.min(...nodes.map(n => safeCoord(n.x)))
    const ymin = Math.min(...nodes.map(n => safeCoord(n.y)))
    const width = Math.max(...nodes.map(n => safeCoord(n.x) + cardSize(n).w)) - xmin
    const height = Math.max(...nodes.map(n => safeCoord(n.y) + cardSize(n).h)) - ymin
    const w = stage.clientWidth || 1200
    const h = stage.clientHeight || 420
    const scaleVal = Math.min((w - 84) / Math.max(1, width), (h - 134) / Math.max(1, height), 1.15)
    zoom = clamp(scaleVal, w < 720 ? 0.45 : 0.28, 1.15)
    tx = w < 720 ? 24 - xmin * zoom : (w - width * zoom) / 2 - xmin * zoom
    ty = 52 + Math.max(2, (h - 140 - height * zoom) / 2) - ymin * zoom
    transform()
  }

  function point(clientX: number, clientY: number) {
    const box = stage.getBoundingClientRect()
    return { x: (clientX - box.left - tx) / zoom, y: (clientY - box.top - ty) / zoom }
  }

  function scale(z: number, x = (stage.clientWidth || 1200) / 2, y = (stage.clientHeight || 420) / 2) {
    const prevCompact = zoom < 0.48
    z = clamp(z, 0.2, 2.5)
    tx = x - ((x - tx) * z) / zoom
    ty = y - ((y - ty) * z) / zoom
    zoom = z
    transform()
    if (prevCompact !== (zoom < 0.48)) renderGraph()
  }

  function status() {
    const list = Object.values(results)
    const errors = list.filter(r => r.error).length
    const alerts = list.flatMap(r => r.alerts)
    const cachedCount = list.filter(r => r.cached).length
    const totalMs = Math.round(list.reduce((sum, r) => sum + (r.durationMs || 0), 0) * 10) / 10
    const liveLabel = portable
      ? 'Local · ' + totalMs + 'ms'
      : 'DuckDB · Live' + (list.length ? ' · ' + (cachedCount === list.length ? 'cached' : totalMs + 'ms') : '')
    const statusEl = $('#status')
    if (statusEl) {
      statusEl.innerHTML =
        '<i class="' +
        (busy ? 'pending' : errors ? 'failed' : '') +
        '"></i>' +
        (busy ? 'Running…' : errors ? errors + ' to fix' : liveLabel)
    }
    const mini = $('.mini-alert')
    if (mini) {
      mini.hidden = !alerts.length || !!active()
      if (!mini.hidden) mini.innerHTML = button('alert', 'warning', alerts[0].text, alerts[0].text)
    }
    for (const [act, count] of [
      ['undo', history.length],
      ['redo', future.length],
    ] as const) {
      const btn = $('[data-act="' + act + '"]') as HTMLButtonElement | null
      if (btn) btn.disabled = !count
    }
  }

  function renderGraph() {
    disposers.forEach(fn => fn())
    disposers = []
    const ctx = { lens, trace, scenario: activeScenario, zoom }
    $('#lines').innerHTML = wires(graph, results, fold, selected, ctx)
    $('#cards').innerHTML = canvasSteps()
      .map(n => card(n, selected, results, fold, ctx))
      .join('')
    app.querySelectorAll<HTMLElement>('[data-chart]').forEach(el => {
      const node = graph.find(s => s.id === el.dataset.chart)
      if (!node) return
      const r = results[node.id]
      if (!r || r.error) return
      try {
        disposers.push(drawChart(el, r.chartRows || r.rows, r.fields, node.cfg, theme, 'card'))
      } catch (e) {
        el.textContent = message(e)
      }
    })
    status()
    updateMinimap()
  }

  function inspect() {
    const s = active()
    panel.hidden = !s
    panel.style.height = clamp(size, 180, Math.max(190, (app.clientHeight || 756) - 195)) + 'px'
    if (!s) {
      panel.innerHTML = ''
      return
    }
    panel.innerHTML = drawer(s, graph, tables, results, tab, page, rows, showConfig, {
      pageTotal: pageTotal || results[s.id]?.count || 0,
      search: gridSearch,
      sortCol: gridSortCol,
      sortDir: gridSortDir,
      baseline,
      explainText: explainCache[s.id] || '',
      trace,
    })
    const prev = panel.querySelector<HTMLButtonElement>('[data-act="prev"]')
    const next = panel.querySelector<HTMLButtonElement>('[data-act="next"]')
    const total = gridSearch ? pageTotal : results[s.id]?.count || 0
    if (prev) prev.disabled = page === 0
    if (next) next.disabled = (page + 1) * 20 >= total
  }

  async function refreshGridRows(resetPage = false) {
    const id = selected
    const cur = session
    if (!id || !cur || !results[id] || results[id].error) return
    if (resetPage) page = 0
    try {
      if (cur.queryPage && (gridSearch || gridSortCol)) {
        const res = await cur.queryPage(id, {
          offset: page * 20,
          size: 20,
          search: gridSearch,
          sortCol: gridSortCol || undefined,
          sortDir: gridSortDir,
        })
        if (cur === session && id === selected) {
          rows = res.rows
          pageTotal = res.total
          inspect()
        }
      } else {
        const data = await cur.page(id, page * 20, 20)
        if (cur === session && id === selected) {
          rows = data
          pageTotal = results[id]?.count || 0
          inspect()
        }
      }
    } catch (e) {
      notice(message(e))
    }
  }

  function choose(id: string, config = false, nextTab: Tab = 'Preview') {
    const step = graph.find(n => n.id === id)
    selected = id
    tab = nextTab
    page = 0
    gridSearch = ''
    gridSortCol = ''
    gridSortDir = 'ASC'
    rows = results[id]?.rows || []
    pageTotal = results[id]?.count || 0
    showConfig = config || step?.kind === 'chart' || !!results[id]?.error
    if (fold && activeScenario.fold?.hiddenIds.includes(id)) {
      fold = false
      renderGraph()
      raf(fit)
    } else {
      renderGraph()
    }
    inspect()
    status()
    if (tab === 'Compiled SQL' && id && !explainCache[id]) void loadExplain(id)
  }

  async function loadExplain(id: string) {
    if (!session?.explain || !id) return
    try {
      explainCache[id] = await session.explain(id)
      if (selected === id && tab === 'Compiled SQL') inspect()
    } catch (e) {
      explainCache[id] = 'EXPLAIN error: ' + message(e)
      if (selected === id && tab === 'Compiled SQL') inspect()
    }
  }

  async function changePage(delta: number) {
    const id = selected
    const total = gridSearch ? pageTotal : results[id]?.count || 0
    const nextPage = page + delta
    if (!session || nextPage < 0 || nextPage * 20 >= total) return
    page = nextPage
    await refreshGridRows(false)
  }

  async function executeLatest() {
    if (running || disposed || pendingSharedSQLRun) return
    const rev = generation
    const snapshot = previous()
    running = true
    try {
      const next = await execute(snapshot, tables)
      if (disposed || generation !== rev) {
        await next.close()
        return
      }
      const old = session
      session = next
      results = next.results
      explainCache = {}
      page = 0
      if (selected && results[selected] && !results[selected].error && (gridSearch || gridSortCol) && next.queryPage) {
        const res = await next.queryPage(selected, {
          offset: 0,
          size: 20,
          search: gridSearch,
          sortCol: gridSortCol || undefined,
          sortDir: gridSortDir,
        })
        rows = res.rows
        pageTotal = res.total
      } else {
        rows = results[selected]?.rows || []
        pageTotal = results[selected]?.count || 0
      }
      busy = false
      renderGraph()
      inspect()
      if (studioNodeId && !modal.hidden) renderChartStudioModal(studioNodeId)
      if (old) await old.close()
    } catch (e) {
      busy = false
      notice(message(e))
      status()
      const statusEl = $('#status')
      if (statusEl) statusEl.textContent = 'Engine error'
      panel.innerHTML =
        '<div class="banner error" role="alert"><strong>Execution failed</strong><span>' +
        esc(message(e)) +
        '</span>' +
        button('run', 'reset', 'Try again', 'Retry') +
        '</div>'
    } finally {
      running = false
      if (generation !== rev && !disposed) void executeLatest()
    }
  }

  function run(delay = 0) {
    generation++
    busy = true
    status()
    clearTimeout(timer)
    timer = window.setTimeout(() => void executeLatest(), delay)
  }

  function update(change: () => void, runDelay = 70) {
    saveHistory()
    change()
    persistWorkspace()
    renderGraph()
    inspect()
    run(runDelay)
  }

  function undo(redo: boolean) {
    const source = redo ? future : history
    const other = redo ? history : future
    if (!source.length) return
    other.push(previous())
    graph = source.pop()!
    if (!active()) selected = ''
    if (activeScenario.fold && !activeScenario.fold.hiddenIds.every(id => graph.some(s => s.id === id))) fold = false
    persistWorkspace()
    renderGraph()
    inspect()
    run()
  }

  function showMenu(html: string, x: number, y: number) {
    pop.innerHTML = html
    pop.hidden = false
    pop.style.left = clamp(x, 8, Math.max(8, innerWidth - pop.offsetWidth - 10)) + 'px'
    pop.style.top = clamp(y, 8, Math.max(8, innerHeight - pop.offsetHeight - 10)) + 'px'
  }

  function closeModal() {
    if (studioChartDisposer) {
      studioChartDisposer()
      studioChartDisposer = null
    }
    studioNodeId = ''
    modal.hidden = true
    modal.innerHTML = ''
    if (lastTriggerEl && lastTriggerEl.isConnected) {
      lastTriggerEl.focus()
      lastTriggerEl = null
    }
  }

  function defaultConfigFor(kind: Kind, source = '', dataset = ''): Config {
    const fields = results[source]?.fields || []
    const names = fields.map(f => f.name)
    const numeric = fields.find(f => isNumber(f.type) && !f.name.endsWith('_id'))?.name || ''
    const firstDim = fields.find(f => !isNumber(f.type))?.name || names[0] || ''
    switch (kind) {
      case 'source':
        return { dataset: dataset || Object.keys(tables)[0] || 'orders' }
      case 'filter':
        return {
          logic: 'AND',
          column: names[0],
          op: '=',
          value: String(results[source]?.rows[0]?.[names[0]] ?? ''),
          rules: [{ column: names[0] || '', op: '=', value: String(results[source]?.rows[0]?.[names[0]] ?? '') }],
        }
      case 'join':
        return { mode: 'LEFT', left: names[0] }
      case 'dedup':
        return { keys: names[0] ? [names[0]] : [], orderDir: 'ASC' }
      case 'aggregate':
        return {
          group: firstDim,
          groups: firstDim ? [firstDim] : [],
          fn: numeric ? 'SUM' : 'COUNT',
          metric: numeric,
          metrics: [{ fn: numeric ? 'SUM' : 'COUNT', column: numeric, alias: (numeric ? 'sum_' + numeric : 'row_count') }],
        }
      case 'select':
        return { columns: fields.map(f => ({ source: f.name, alias: f.name, cast: '', included: true })) }
      case 'derive':
        return { alias: 'new_value', expr: numeric ? '"' + numeric.replaceAll('"', '""') + '" * 1.2' : '1' }
      case 'sort':
        return { sortBy: [{ column: numeric || names[0] || '', dir: 'DESC' }], limit: 50, offset: 0 }
      case 'union':
        return { unionMode: 'ALL' }
      case 'sql':
        return { query: 'SELECT * FROM input\nLIMIT 50' }
      case 'chart':
        return { ...inferAxes(fields), plot: 'bar', limit: 12, title: 'New chart', order: 'DESC', palette: 'observable10' }
    }
  }

  function add(kind: Kind, source = '', pos?: { x: number; y: number }, dataset = '') {
    const src = canvasSteps().find(s => s.id === source)
    const cfg = defaultConfigFor(kind, source, dataset)
    const id = 'node_' + ++counter
    const label = kind === 'source' ? tables[cfg.dataset!]?.name || 'Source' : labels[kind]
    const stageRect = stage.getBoundingClientRect()
    const center = point(stageRect.left + (stage.clientWidth || 1000) / 2, stageRect.top + (stage.clientHeight || 400) / 2)
    const inputs = Array.from({ length: need(kind) }, (_, i) => (i === 0 ? source : ''))
    const nb: Step = {
      id,
      kind,
      cfg,
      label,
      inputs,
      x: pos?.x ?? (src ? src.x + cardSize(src).w + 112 : center.x - 105),
      y: pos?.y ?? (src ? src.y : center.y - 75),
    }
    if (!pos) {
      while (canvasSteps().some(n => Math.abs(n.x - nb.x) < cardSize(n).w + 18 && Math.abs(n.y - nb.y) < cardSize(n).h + 18)) {
        nb.y += 185
      }
    }
    saveHistory()
    graph = [...graph, nb]
    persistWorkspace()
    renderGraph()
    choose(id, true)
    run()
    const bounds = cardSize(nb)
    if (
      (nb.x + bounds.w) * zoom + tx > (stage.clientWidth || 1000) ||
      nb.x * zoom + tx < 0 ||
      (nb.y + bounds.h) * zoom + ty > (stage.clientHeight || 400) ||
      nb.y * zoom + ty < 46
    ) {
      tx = ((stage.clientWidth || 1000) - bounds.w * zoom) / 2 - nb.x * zoom
      ty = Math.max(58, ((stage.clientHeight || 400) - bounds.h * zoom) / 2) - nb.y * zoom
      transform()
    }
  }

  function spliceNodeOnWire(targetId: string, slot: number, kind: Kind) {
    const target = graph.find(s => s.id === targetId)
    if (!target) return
    const srcId = target.inputs[slot]
    if (!srcId) return
    const src = graph.find(s => s.id === srcId)
    const id = 'node_' + ++counter
    const cfg = defaultConfigFor(kind, srcId)
    const midX = src ? Math.round((src.x + target.x) / 2) : target.x - 240
    const midY = src ? Math.round((src.y + target.y) / 2) : target.y
    const inserted: Step = {
      id,
      kind,
      label: labels[kind],
      x: midX,
      y: midY,
      inputs: Array.from({ length: need(kind) }, (_, i) => (i === 0 ? srcId : '')),
      cfg,
    }
    update(() => {
      fold = false
      graph = [
        ...graph.map(s =>
          s.id === targetId
            ? { ...s, inputs: s.inputs.map((inp, idx) => (idx === slot ? id : inp)) }
            : s,
        ),
        inserted,
      ]
      graph = autoLayout(graph, 'LR')
    })
    choose(id, true)
    raf(fit)
    notice('Inserted ' + labels[kind] + ' between ' + (src?.label || srcId) + ' and ' + target.label)
  }

  function insertPreAggregateForJoin() {
    const s = active()
    if (!s || s.kind !== 'join' || !s.inputs[1]) return
    if (!baseline) baseline = captureSnapshot(graph, results, 'Before Pre-Aggregate')
    const rightId = s.inputs[1]
    const rightStep = graph.find(n => n.id === rightId)
    const rightFields = results[rightId]?.fields || []
    const pairs = normalizeJoinKeys(s.cfg)
    const rightKeys = pairs.map(p => p.right).filter(Boolean)
    if (!rightKeys.length) {
      notice('Configure join keys first.')
      return
    }
    const keySet = new Set(rightKeys)
    const aggMetrics: AggMetric[] = [{ fn: 'COUNT', column: '', alias: 'right_row_count' }]
    for (const f of rightFields) {
      if (keySet.has(f.name)) continue
      if (isNumber(f.type) && !/(^id$|_id$|^id_)/i.test(f.name)) {
        aggMetrics.push({ fn: 'SUM', column: f.name, alias: 'total_' + f.name })
      } else if (aggMetrics.length < 4) {
        aggMetrics.push({ fn: 'STRING_AGG', column: f.name, alias: f.name + '_list' })
      }
    }
    const aggId = 'preagg_' + ++counter
    const aggStep: Step = {
      id: aggId,
      kind: 'aggregate',
      label: (rightStep?.label.replace(/\.csv$/i, '') || 'Right') + ' (Pre-Agg)',
      x: (rightStep?.x ?? s.x - 240) + 180,
      y: rightStep?.y ?? s.y + 120,
      inputs: [rightId],
      cfg: { groups: rightKeys, group: rightKeys[0], metrics: aggMetrics },
    }
    update(() => {
      fold = false
      s.cfg = { ...s.cfg, dedup: false }
      graph = [
        ...graph.map(n => (n.id === s.id ? { ...n, inputs: [n.inputs[0], aggId] } : n)),
        aggStep,
      ]
      graph = autoLayout(graph, 'LR')
    })
    choose(s.id, false, 'Diff')
    raf(fit)
    notice('Inserted Pre-Aggregate node on right branch — join grain is now 1:1 / N:1!')
  }

  function remove(bypass = false) {
    const id = selected
    const node = active()
    if (!id || !node) return
    const upstream = node.inputs[0] || ''
    update(() => {
      graph = graph
        .filter(s => s.id !== id)
        .map(s => ({
          ...s,
          inputs: s.inputs.map(i => (i === id ? (bypass ? upstream : '') : i)),
        }))
      fold = false
      selected = ''
    })
    if (bypass && upstream) notice('Deleted ' + node.label + ' and reconnected upstream wire.')
  }

  function duplicateSelected() {
    const s = active()
    if (!s) return
    const id = 'node_' + ++counter
    const copy: Step = {
      ...JSON.parse(JSON.stringify(s)),
      id,
      label: s.label + ' (copy)',
      x: s.x + 36,
      y: s.y + 44,
    }
    update(() => {
      graph = [...graph, copy]
    })
    choose(id, true)
    notice('Duplicated ' + s.label)
  }

  function removeWire(target: string, slot: number) {
    const s = graph.find(n => n.id === target)
    if (!s) return
    update(() => {
      s.inputs[slot] = ''
      fold = false
    })
    choose(target, true)
  }

  function attach(source: string, target: string, slot: number) {
    try {
      const next = connect(graph, source, target, slot)
      const s = next.find(n => n.id === target)!
      s.cfg = { ...s.cfg }
      const fields = results[source]?.fields || []
      const first = fields[0]?.name
      if (s.kind === 'join') {
        const opposite = slot === 0 ? s.cfg.right : s.cfg.left
        const key = fields.find(f => f.name === opposite)?.name || first
        if (slot === 0) s.cfg.left = key
        else s.cfg.right = key
        const pairs = normalizeJoinKeys(s.cfg)
        if (pairs.length) {
          pairs[0] = { left: s.cfg.left || '', right: s.cfg.right || '' }
          s.cfg.joinKeys = pairs
        }
      } else if (s.kind === 'filter') {
        s.cfg.column = first
        s.cfg.rules = [{ column: first || '', op: s.cfg.op || '=', value: s.cfg.value ?? '' }]
      } else if (s.kind === 'aggregate' && !s.cfg.metric && !s.cfg.metrics?.length) {
        s.cfg.fn = 'COUNT'
        s.cfg.metric = ''
      } else if (s.kind === 'select' && !s.cfg.columns?.length) {
        s.cfg.columns = fields.map(f => ({ source: f.name, alias: f.name, cast: '', included: true }))
      } else if (s.kind === 'chart') {
        Object.assign(s.cfg, inferAxes(fields))
      }
      update(() => {
        graph = next
        fold = false
      })
      choose(target, true)
    } catch (e) {
      notice(message(e))
    }
  }

  function editConfig(field: string, value: unknown) {
    const step = active()
    if (!step) return
    update(() => {
      step.cfg = { ...step.cfg, [field]: value }
      if (field === 'y') delete step.cfg.scaleMax
      if (field === 'dataset') step.label = tables[step.cfg.dataset!]?.name || 'Source'
      if (field === 'fn' && value === 'COUNT') step.cfg.metric = ''
      if (field === 'fn' && ['SUM', 'AVG'].includes(String(value)) && !step.cfg.metric) {
        step.cfg.metric = results[step.inputs[0]]?.fields.find(f => isNumber(f.type))?.name
      }
      if (field === 'title' && step.kind === 'chart' && typeof value === 'string' && value.trim()) {
        step.label = value.trim().slice(0, 80)
      }
    })
  }

  function exportContent(mode: ExportMode, only = false): { content: string; filename: string; dbtFiles?: ReturnType<typeof exportDbtProject> } {
    const error = graph.find(n => results[n.id]?.error)
    if (error && !only && mode !== 'json' && mode !== 'markdown') {
      throw Error('Resolve ' + error.label + ' before exporting the pipeline.')
    }
    const targetId = only ? selected : undefined
    switch (mode) {
      case 'sql':
        return { content: exportFriendlySQL(graph, tables, schemas(results), targetId).sql, filename: 'flowsql.sql' }
      case 'python':
        return { content: exportPythonPolars(graph, tables, schemas(results), targetId), filename: 'flowsql_polars.py' }
      case 'dbt': {
        const dbtFiles = exportDbtProject(graph, tables, results, projectTitle)
        const idx = clamp(dbtFileIndex, 0, Math.max(0, dbtFiles.length - 1))
        dbtFileIndex = idx
        return { content: dbtFiles[idx]?.content || '', filename: dbtFiles[idx]?.path.split('/').pop() || 'dbt_project.yml', dbtFiles }
      }
      case 'markdown': {
        const diffs = baseline ? compareSnapshot(baseline, graph, results) : undefined
        return { content: exportMarkdownAudit(projectTitle, graph, tables, results, diffs), filename: 'flowsql-audit.md' }
      }
      case 'json':
        return {
          content: JSON.stringify(serializePipeline(projectTitle, graph, tables, activeScenario.id), null, 2) + '\n',
          filename: 'pipeline.flowsql.json',
        }
    }
  }

  function openExport(mode: ExportMode) {
    if (busy) throw Error('Wait for the current run to finish.')
    exportMode = mode
    const out = exportContent(mode)
    modal.hidden = false
    const tabs: Array<[ExportMode, string]> = [
      ['sql', 'DuckDB SQL'],
      ['dbt', 'dbt Project'],
      ['python', 'Python (Polars)'],
      ['markdown', 'Audit Report (.md)'],
      ['json', 'Pipeline JSON'],
    ]
    const dbtBar =
      mode === 'dbt' && out.dbtFiles
        ? '<div class="dbt-files">' +
          out.dbtFiles
            .map(
              (f, i) =>
                '<button type="button" class="' +
                (i === dbtFileIndex ? 'on' : '') +
                '" data-act="dbt-file:' +
                i +
                '">' +
                esc(f.path) +
                '</button>',
            )
            .join('') +
          '</div>'
        : ''
    modal.innerHTML =
      '<section class="dialog" role="dialog" aria-modal="true" aria-label="Export pipeline">' +
      '<header><strong>Export Pipeline</strong>' +
      button('hide-modal', 'close', 'Close export') +
      '</header>' +
      '<div class="tabs" role="tablist">' +
      tabs
        .map(([id, label]) =>
          button(id, 'code', label, label, mode === id ? 'active' : '', 'role="tab" aria-selected="' + String(mode === id) + '"'),
        )
        .join('') +
      '</div>' +
      dbtBar +
      '<pre>' +
      esc(out.content) +
      '</pre>' +
      '<footer><span>' +
      (mode === 'dbt'
        ? 'dbt Core 1.10.5+ & dbt v2 compatible (uses modern data_tests + arguments).'
        : mode === 'markdown'
          ? 'Paste directly into GitHub PRs, Linear, Notion, or Slack.'
          : 'Demo data is embedded. Keep uploaded files beside the script.') +
      '</span>' +
      button('share-link', 'share', 'Copy shareable URL', 'Share Link', 'secondary') +
      button('copy', 'copy', 'Copy code', 'Copy', 'secondary') +
      button('download', 'download', 'Download ' + out.filename, 'Download', 'primary') +
      '</footer></section>'
    modal.querySelector('button')?.focus()
  }

  function renderChartStudioModal(nodeId: string) {
    const s = graph.find(n => n.id === nodeId)
    if (!s || s.kind !== 'chart') return
    const r = results[s.id]
    const fields = results[s.inputs[0]]?.fields || r?.fields || []
    const cols = fields.map(f => f.name)
    const nums = fields.filter(f => isNumber(f.type)).map(f => f.name)
    const p = resolveChart(s.cfg, fields)
    studioNodeId = nodeId
    modal.hidden = false
    if (studioChartDisposer) {
      studioChartDisposer()
      studioChartDisposer = null
    }
    modal.innerHTML =
      '<section class="dialog studio-dialog" role="dialog" aria-modal="true" aria-label="Expanded Chart Studio">' +
      '<header><strong>Chart Studio · ' +
      esc(selfLabel(s)) +
      '</strong>' +
      button('hide-modal', 'close', 'Close Chart Studio') +
      '</header>' +
      '<div class="studio-body">' +
      '<div class="studio-canvas-wrap"><div id="studio-plot" class="studio-plot"></div></div>' +
      '<aside class="studio-sidebar">' +
      '<div class="studio-sec"><span class="ss-title">Chart Type</span>' +
      switcher(s.cfg) +
      '</div>' +
      '<div class="studio-sec"><span class="ss-title">Encodings</span>' +
      '<label><span>Title</span><input data-cfg="title" value="' +
      esc(s.cfg.title || s.label) +
      '" /></label>' +
      '<label><span>Subtitle</span><input data-cfg="subtitle" value="' +
      esc(s.cfg.subtitle || '') +
      '" placeholder="Optional subtitle…" /></label>' +
      '<label><span>X-axis</span><select data-cfg="x">' +
      opts(cols, p.x) +
      '</select></label>' +
      '<label><span>Y-axis</span><select data-cfg="y">' +
      opts(nums, p.y, 'Numeric…') +
      '</select></label>' +
      '<label><span>Color / Series</span><select data-cfg="color">' +
      opts(cols, p.color, 'None') +
      '</select></label>' +
      '<div class="two-col"><label><span>Sort Y</span><select data-cfg="order">' +
      opts(['DESC', 'ASC'], p.order) +
      '</select></label><label><span>Top N</span><input type="number" min="1" max="200" data-cfg="limit" value="' +
      p.limit +
      '" /></label></div>' +
      '</div>' +
      '<div class="studio-sec"><span class="ss-title">Accessibility & Formatting</span>' +
      '<div class="two-col"><label><span>Palette</span><select data-cfg="palette">' +
      opts(['observable10', 'okabe-ito'], p.palette) +
      '</select></label><label><span>Format</span><select data-cfg="format">' +
      opts(['auto', 'compact', 'currency', 'percent'], p.format) +
      '</select></label></div>' +
      '<label class="check"><input type="checkbox" data-cfg="decal" ' +
      (p.decal ? 'checked' : '') +
      ' />CVD Decal Patterns</label>' +
      '<label class="check"><input type="checkbox" data-cfg="showLegend" ' +
      (p.showLegend ? 'checked' : '') +
      ' />Show Legend</label>' +
      '</div>' +
      '<div class="studio-sec"><span class="ss-title">Publication Export</span>' +
      '<label><span>Background</span><select data-studio-bg>' +
      opts(['dark', 'light', 'transparent'], studioExportBg) +
      '</select></label>' +
      '<div class="studio-export-row">' +
      button('studio-save:svg', 'download', 'Export vector SVG', 'SVG Vector', 'secondary') +
      button('studio-save:png', 'download', 'Export 2x Retina PNG', 'PNG 2×', 'primary') +
      '</div></div></aside></div></section>'

    const plotEl = modal.querySelector('#studio-plot') as HTMLElement | null
    if (plotEl && r && !r.error) {
      studioChartDisposer = drawChart(plotEl, r.chartRows || r.rows, r.fields, s.cfg, theme, 'studio')
    }
  }

  function openRenameModal() {
    const s = active()
    if (!s) return
    modal.hidden = false
    modal.innerHTML =
      '<section class="dialog small-dialog" role="dialog" aria-modal="true" aria-label="Rename node">' +
      '<header><strong>Rename Node</strong>' +
      button('hide-modal', 'close', 'Close') +
      '</header>' +
      '<div class="small-body"><label><span>Node display name</span><input id="rename-input" type="text" maxlength="80" value="' +
      esc(selfLabel(s)) +
      '" /></label></div>' +
      '<footer><span></span>' +
      button('hide-modal', '', 'Cancel', 'Cancel', 'secondary') +
      button('rename-save', 'check', 'Save name', 'Save', 'primary') +
      '</footer></section>'
    const inp = modal.querySelector('#rename-input') as HTMLInputElement | null
    inp?.focus()
    inp?.select()
  }

  function openCommandPalette(initialQuery = '') {
    modal.hidden = false
    const renderItems = (query: string) => {
      const q = query.trim().toLowerCase()
      const items: Array<{ group: string; label: string; hint: string; icon: string; act: string }> = []

      for (const s of graph) {
        items.push({
          group: 'Nodes',
          label: selfLabel(s),
          hint: labels[s.kind] + (results[s.id] ? ' · ' + results[s.id].count + ' rows' : ''),
          icon: s.kind,
          act: 'cmd-jump:' + s.id,
        })
        for (const f of results[s.id]?.fields || []) {
          items.push({
            group: 'Columns (Trace Lineage)',
            label: f.name,
            hint: selfLabel(s) + ' · ' + f.type,
            icon: 'lineage',
            act: 'cmd-col:' + s.id + ':' + f.name,
          })
        }
      }
      for (const sc of scenarios) {
        items.push({ group: 'Scenarios', label: sc.title, hint: sc.tagline, icon: 'folder', act: 'scenario:' + sc.id })
      }
      items.push(
        { group: 'Actions', label: 'Auto-Layout DAG (LR)', hint: 'Shortcut: L', icon: 'layout', act: 'auto-layout' },
        { group: 'Actions', label: 'Toggle Dark / Light Theme', hint: 'Current: ' + theme, icon: theme === 'dark' ? 'sun' : 'moon', act: 'theme-toggle' },
        { group: 'Actions', label: 'Pin Baseline Snapshot (Diff)', hint: 'Compare before vs after', icon: 'snapshot', act: 'pin-baseline' },
        { group: 'Actions', label: 'Export Pipeline (SQL / dbt / Polars / MD)', hint: 'Open export dialog', icon: 'code', act: 'export' },
        { group: 'Actions', label: 'Copy Shareable URL Link', hint: 'deflate-raw #flow hash', icon: 'share', act: 'share-link' },
        { group: 'Actions', label: 'Lens: Health & Cardinality', hint: 'Canvas overlay', icon: 'warning', act: 'lens:health' },
        { group: 'Actions', label: 'Lens: Row-Count Delta %', hint: 'Canvas overlay', icon: 'diff', act: 'lens:delta' },
        { group: 'Actions', label: 'Lens: Execution Timing Heatmap', hint: 'Canvas overlay', icon: 'timer', act: 'lens:timing' },
      )

      const filtered = q
        ? items.filter(it => (it.label + ' ' + it.hint + ' ' + it.group).toLowerCase().includes(q)).slice(0, 18)
        : items.filter(it => it.group !== 'Columns (Trace Lineage)').slice(0, 14)

      if (!filtered.length) return '<div class="empty">No matching nodes, columns, or commands.</div>'
      return filtered
        .map(
          it =>
            '<button type="button" class="cmd-item" data-act="' +
            esc(it.act) +
            '">' +
            icon(it.icon, 15) +
            '<span class="cmd-lbl">' +
            esc(it.label) +
            '</span><small class="cmd-hint">' +
            esc(it.hint) +
            '</small><em class="cmd-grp">' +
            esc(it.group) +
            '</em></button>',
        )
        .join('')
    }

    modal.innerHTML =
      '<section class="dialog cmd-dialog" role="dialog" aria-modal="true" aria-label="Command palette">' +
      '<div class="cmd-head">' +
      icon('search', 16) +
      '<input id="cmd-input" type="search" placeholder="Jump to node, search columns for lineage, switch scenario or lens…" value="' +
      esc(initialQuery) +
      '" aria-label="Search commands, nodes, and columns" />' +
      button('hide-modal', 'close', 'Close palette') +
      '</div><div id="cmd-list" class="cmd-list">' +
      renderItems(initialQuery) +
      '</div></section>'

    const inp = modal.querySelector('#cmd-input') as HTMLInputElement | null
    const list = modal.querySelector('#cmd-list') as HTMLElement | null
    inp?.addEventListener('input', () => {
      if (list) list.innerHTML = renderItems(inp.value)
    })
    inp?.focus()
  }

  function openShortcutsModal() {
    modal.hidden = false
    const rowsData: Array<[string, string]> = [
      ['Ctrl / ⌘ + K', 'Open Command Palette (nodes, columns, actions)'],
      ['L', 'Sugiyama Auto-Layout DAG'],
      ['0', 'Fit entire pipeline to viewport'],
      ['Ctrl / ⌘ + Z / Shift + Z', 'Undo / Redo graph edits'],
      ['Ctrl / ⌘ + D', 'Duplicate selected node'],
      ['Shift + Backspace', 'Bypass-delete node (reconnects upstream wire)'],
      ['Delete', 'Delete selected node'],
      ['Escape', 'Close modal / popover / deselect node'],
      ['?', 'Show keyboard shortcuts'],
    ]
    modal.innerHTML =
      '<section class="dialog small-dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">' +
      '<header><strong>Keyboard Shortcuts</strong>' +
      button('hide-modal', 'close', 'Close') +
      '</header><div class="shortcuts-list">' +
      rowsData.map(([k, desc]) => '<div class="sc-row"><kbd>' + esc(k) + '</kbd><span>' + esc(desc) + '</span></div>').join('') +
      '</div></section>'
    modal.querySelector('button')?.focus()
  }

  async function clipboard(text: string) {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const temp = document.createElement('textarea')
      temp.value = text
      app.append(temp)
      temp.select()
      const ok = document.execCommand('copy')
      temp.remove()
      if (!ok) throw Error('Clipboard blocked. Select and copy manually.')
    }
    notice('Copied to clipboard')
  }

  function loadScenarioById(id: string, empty = false) {
    saveHistory()
    baseline = null
    trace = null
    explainCache = {}
    if (empty) {
      projectTitle = 'Untitled pipeline'
      graph = []
      fold = false
      selected = ''
    } else {
      activeScenario = getScenario(id)
      projectTitle = activeScenario.title
      tables = activeScenario.tables()
      graph = activeScenario.steps()
      fold = !!activeScenario.fold
      selected = activeScenario.defaultSelected
    }
    tab = 'Preview'
    showConfig = false
    results = {}
    rows = []
    page = 0
    pageTotal = 0
    gridSearch = ''
    gridSortCol = ''
    const titleEl = $('#project-title')
    if (titleEl) titleEl.textContent = projectTitle
    persistWorkspace()
    renderGraph()
    inspect()
    fit()
    run()
  }

  async function handleShareLink() {
    const payload = serializePipeline(projectTitle, graph, tables, activeScenario.id)
    const hash = await encodeShareHash(payload)
    const base = typeof location !== 'undefined' ? location.href.split('#')[0] : 'https://flowsql.netlify.app/'
    const url = base + hash
    if (typeof history !== 'undefined' && typeof window !== 'undefined' && window.history?.replaceState) {
      try {
        window.history.replaceState(null, '', hash)
      } catch {
        // Ignore file:// replaceState restrictions
      }
    }
    if (url.length > 16000) {
      notice('Pipeline link is large (' + url.length + ' chars) — prefer Export → Pipeline JSON for sharing.')
    }
    await clipboard(url)
    notice('Shareable link copied (' + hash.length + ' chars, deflate-raw compressed)')
  }

  async function action(actStr: string, el: HTMLElement, event: MouseEvent) {
    const parts = actStr.split(':')
    const name = parts[0]
    const arg = parts[1]
    const extra = parts[2]
    const extra2 = parts[3]
    const s = active()
    const box = el.getBoundingClientRect()

    switch (name) {
      case 'run':
        pendingSharedSQLRun = false
        run()
        break

      case 'project':
        showMenu(
          '<div class="pop-title">Built-in Debugging Scenarios</div>' +
            scenarios.map(sc => button('scenario:' + sc.id, 'folder', sc.tagline, sc.title)).join('') +
            '<div class="pop-sep"></div><div class="pop-title">Workspace</div>' +
            button('new', 'plus', 'Start blank pipeline', 'New empty pipeline') +
            button('upload', 'upload', 'Upload CSV, Parquet, or JSON', 'Upload CSV / Parquet / JSON') +
            button('import-json', 'folder', 'Import saved .flowsql.json', 'Import Pipeline JSON') +
            button('json', 'download', 'Export pipeline as .flowsql.json', 'Save Pipeline JSON') +
            (activeScenario.fold && activeScenario.fold.hiddenIds.every(id => graph.some(n => n.id === id))
              ? button('expand', 'join', 'Toggle folded branch', fold ? 'Expand ' + activeScenario.fold.expandLabel : 'Collapse ' + activeScenario.fold.expandLabel)
              : '') +
            button('clear-storage', 'reset', 'Reset local auto-save', 'Reset saved workspace'),
          box.left - 80,
          box.bottom + 8,
        )
        break

      case 'scenario':
        closeModal()
        loadScenarioById(arg, false)
        break
      case 'demo':
        loadScenarioById('revenue', false)
        break
      case 'new':
        loadScenarioById('revenue', true)
        break
      case 'clear-storage':
        clearWorkspaceStorage()
        loadScenarioById('revenue', false)
        notice('Workspace reset to default scenario.')
        break

      case 'expand':
        fold = !fold
        if (fold && activeScenario.fold?.hiddenIds.includes(selected)) selected = activeScenario.defaultSelected
        renderGraph()
        inspect()
        fit()
        break

      case 'lens':
        applyLens((arg as CanvasLens) || 'health')
        if (modal && !modal.hidden) closeModal()
        break

      case 'theme-toggle':
        applyTheme(theme === 'dark' ? 'light' : 'dark')
        renderGraph()
        if (studioNodeId && !modal.hidden) renderChartStudioModal(studioNodeId)
        break

      case 'toggle-minimap':
        showMinimap = !showMinimap
        savePrefs({ minimap: showMinimap })
        updateMinimap()
        break

      case 'auto-layout':
        closeModal()
        update(() => {
          fold = false
          graph = autoLayout(graph, 'LR')
        }, 0)
        raf(fit)
        notice('Applied Sugiyama LR auto-layout.')
        break

      case 'pin-baseline':
        closeModal()
        baseline = captureSnapshot(graph, results, 'Pinned (' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ')')
        inspect()
        notice('Baseline snapshot pinned — inspect the Diff tab after editing.')
        break

      case 'clear-baseline':
        baseline = null
        inspect()
        break

      case 'add-menu':
        showMenu(fullNodeMenu('add') + '<div class="pop-sep"></div>' + button('upload', 'upload', 'Upload CSV, Parquet, or JSON', 'Upload CSV / Parquet / JSON'), box.left, box.bottom + 7)
        break

      case 'add':
        if (arg === 'source') {
          showMenu(
            '<div class="pop-title">Local datasets</div>' +
              button('upload', 'upload', 'Upload CSV, Parquet, or JSON', 'Upload CSV / Parquet / JSON') +
              Object.entries(tables)
                .map(([k, t]) => button('dataset:' + k, 'source', t.name, t.name))
                .join(''),
            box.left,
            box.bottom + 4,
          )
        } else {
          add(arg as Kind, selected)
        }
        break

      case 'dataset':
        add('source', '', undefined, arg)
        break

      case 'upload':
      case 'replace':
        replaceId = name === 'replace' ? selected : ''
        file.click()
        break

      case 'import-json':
        importJsonInput?.click()
        break

      case 'undo':
        undo(false)
        break
      case 'redo':
        undo(true)
        break
      case 'in':
        scale(zoom * 1.18)
        break
      case 'out':
        scale(zoom / 1.18)
        break
      case 'normal':
        scale(1)
        break
      case 'fit':
        fit()
        break

      case 'alert':
        choose(graph.find(n => results[n.id]?.alerts.length)?.id || '', false, 'Diagnostics')
        break

      case 'edge':
        showMenu(
          button('inspect:' + arg, 'preview', 'Inspect destination', 'Inspect destination') +
            button('splice:' + arg + ':' + extra, 'plus', 'Insert node on this wire', 'Insert node on wire…') +
            button('disconnect:' + arg + ':' + extra, 'clear', 'Disconnect wire', 'Disconnect wire', 'delete'),
          event.clientX,
          event.clientY,
        )
        break

      case 'splice': {
        const spliceKinds: Kind[] = ['filter', 'dedup', 'select', 'derive', 'sort', 'aggregate', 'sql']
        showMenu(
          '<div class="pop-title">Insert on wire</div>' +
            spliceKinds
              .map(k => button('splice-add:' + arg + ':' + extra + ':' + k, k, 'Insert ' + labels[k], labels[k]))
              .join(''),
          event.clientX,
          event.clientY,
        )
        break
      }

      case 'splice-add':
        spliceNodeOnWire(arg, Number(extra), extra2 as Kind)
        break

      case 'disconnect':
        removeWire(arg, +extra)
        break
      case 'inspect':
        choose(arg)
        break

      case 'node-menu':
        showMenu(
          button('config-open', 'settings', 'Configure', 'Configure') +
            button('visualize', 'chart', 'Create chart', 'Visualize →') +
            button('duplicate', 'duplicate', 'Duplicate node (Ctrl+D)', 'Duplicate') +
            button('rename', 'edit', 'Rename node', 'Rename') +
            button('bypass-remove', 'arrow', 'Bypass & delete (Shift+Backspace)', 'Bypass & Delete') +
            button('remove', 'clear', 'Delete node', 'Delete node', 'delete'),
          box.left,
          box.bottom,
        )
        break

      case 'duplicate':
        duplicateSelected()
        break
      case 'remove':
        remove(false)
        break
      case 'bypass-remove':
        remove(true)
        break
      case 'rename':
        lastTriggerEl = el
        openRenameModal()
        break
      case 'rename-save': {
        const inp = modal.querySelector('#rename-input') as HTMLInputElement | null
        const val = inp?.value.trim()
        if (s && val) {
          update(() => {
            s.label = val.slice(0, 80)
            if (s.kind === 'chart') s.cfg.title = s.label
          })
        }
        closeModal()
        break
      }

      case 'close':
        choose('')
        break

      case 'tab':
        tab = arg as Tab
        inspect()
        if (tab === 'Compiled SQL' && selected && !explainCache[selected]) void loadExplain(selected)
        break

      case 'prev':
      case 'next':
        await changePage(name === 'prev' ? -1 : 1)
        break

      case 'sort-col':
        if (gridSortCol === arg) gridSortDir = gridSortDir === 'ASC' ? 'DESC' : 'ASC'
        else {
          gridSortCol = arg
          gridSortDir = 'ASC'
        }
        await refreshGridRows(true)
        break

      case 'sort-clear':
        gridSortCol = ''
        await refreshGridRows(true)
        break

      case 'download-csv':
      case 'download-json': {
        if (!s || !session?.exportRows || !results[s.id]) break
        const allRows = await session.exportRows(s.id, 50000)
        const slug = (selfLabel(s).replace(/[^a-z0-9._-]+/gi, '-') || s.id).slice(0, 50)
        if (name === 'download-csv') {
          download(new Blob([rowsToSafeCSV(allRows, results[s.id].fields, true)], { type: 'text/csv;charset=utf-8' }), slug + '.csv')
          notice('Downloaded OWASP-safe CSV (' + allRows.length + ' rows)')
        } else {
          download(new Blob([rowsToJSON(allRows)], { type: 'application/json;charset=utf-8' }), slug + '.json')
          notice('Downloaded JSON (' + allRows.length + ' rows)')
        }
        break
      }

      case 'config':
        showConfig = !showConfig
        inspect()
        break
      case 'config-open':
        showConfig = true
        inspect()
        break
      case 'visualize':
        if (s) add('chart', s.id)
        break

      case 'fix':
        if (s) {
          if (!baseline && !s.cfg.dedup) baseline = captureSnapshot(graph, results, 'Before Deduplicate')
          editConfig('dedup', !s.cfg.dedup)
        }
        break

      case 'preagg':
        insertPreAggregateForJoin()
        break

      case 'quick-filter': {
        if (!s) break
        const colName = arg
        const val = parts.slice(2).join(':')
        const id = 'node_' + ++counter
        const nb: Step = {
          id,
          kind: 'filter',
          label: colName + ' = ' + val,
          x: s.x + cardSize(s).w + 112,
          y: s.y,
          inputs: [s.id],
          cfg: { logic: 'AND', column: colName, op: '=', value: val, rules: [{ column: colName, op: '=', value: val }] },
        }
        update(() => {
          graph = [...graph, nb]
        })
        choose(id, false)
        notice('Created Filter node: ' + colName + ' = ' + val)
        break
      }

      case 'trace-col':
        if (!s) break
        if (trace && trace.focusNode === s.id && trace.focusColumn === arg) {
          trace = null
          if (lens === 'lineage') applyLens('health')
          else renderGraph()
          inspect()
        } else {
          trace = traceColumnLineage(graph, results, s.id, arg)
          applyLens('lineage')
          inspect()
          notice('Tracing lineage for "' + arg + '" across pipeline.')
        }
        break

      case 'clear-trace':
        trace = null
        if (lens === 'lineage') applyLens('health')
        else renderGraph()
        inspect()
        break

      case 'load-explain':
        if (selected) await loadExplain(selected)
        break

      // Multi-rule filter config actions
      case 'filter-add':
        if (s) {
          const cols = results[s.inputs[0]]?.fields.map(f => f.name) || []
          const rules: FilterRule[] = [...normalizeFilterRules(s.cfg), { column: cols[0] || '', op: '=', value: '' }]
          update(() => {
            s.cfg = { ...s.cfg, rules, column: rules[0].column, op: rules[0].op, value: rules[0].value }
          })
        }
        break

      case 'filter-del':
        if (s) {
          const rules = normalizeFilterRules(s.cfg).filter((_, i) => i !== Number(arg))
          if (rules.length) {
            update(() => {
              s.cfg = { ...s.cfg, rules, column: rules[0].column, op: rules[0].op, value: rules[0].value }
            })
          }
        }
        break

      // Composite join keys config actions
      case 'joinkey-add':
        if (s) {
          const lCols = results[s.inputs[0]]?.fields.map(f => f.name) || []
          const rCols = results[s.inputs[1]]?.fields.map(f => f.name) || []
          const pairs: JoinKeyPair[] = [...normalizeJoinKeys(s.cfg), { left: lCols[0] || '', right: rCols[0] || '' }]
          update(() => {
            s.cfg = { ...s.cfg, joinKeys: pairs, left: pairs[0].left, right: pairs[0].right }
          })
        }
        break

      case 'joinkey-del':
        if (s) {
          const pairs = normalizeJoinKeys(s.cfg).filter((_, i) => i !== Number(arg))
          if (pairs.length) {
            update(() => {
              s.cfg = { ...s.cfg, joinKeys: pairs, left: pairs[0].left, right: pairs[0].right }
            })
          }
        }
        break

      // Dedup key chips
      case 'dedup-key':
        if (s) {
          const keys = new Set((s.cfg.keys || []).filter(Boolean))
          if (keys.has(arg)) keys.delete(arg)
          else keys.add(arg)
          editConfig('keys', Array.from(keys))
        }
        break

      // Aggregate multi-group & multi-metric actions
      case 'agg-group':
        if (s) {
          const groups = new Set(normalizeAggGroups(s.cfg))
          if (groups.has(arg)) groups.delete(arg)
          else groups.add(arg)
          const arr = Array.from(groups)
          update(() => {
            s.cfg = { ...s.cfg, groups: arr, group: arr[0] || '' }
          })
        }
        break

      case 'agg-add':
        if (s) {
          const metrics = [...normalizeAggMetrics(s.cfg), { fn: 'COUNT', column: '', alias: 'row_count_' + (normalizeAggMetrics(s.cfg).length + 1) }]
          editConfig('metrics', metrics)
        }
        break

      case 'agg-del':
        if (s) {
          const metrics = normalizeAggMetrics(s.cfg).filter((_, i) => i !== Number(arg))
          if (metrics.length) editConfig('metrics', metrics)
        }
        break

      case 'apply-sql': {
        const ta = panel.querySelector<HTMLTextAreaElement>('[data-sql-editor]')
        if (s && ta) editConfig('query', ta.value)
        break
      }

      case 'plot':
        editConfig('plot', arg as Plot)
        break

      case 'studio':
        lastTriggerEl = el
        if (arg && arg !== selected) choose(arg)
        studioExportBg = theme
        renderChartStudioModal(arg || selected)
        break

      case 'save':
      case 'studio-save': {
        const target = name === 'studio-save' ? graph.find(n => n.id === studioNodeId) : s
        if (!target) break
        const r = results[target.id]
        const fmt = arg === 'svg' ? 'svg' : 'png'
        const bg = name === 'studio-save' ? studioExportBg : theme
        const cardPlotEl = $('[data-chart="' + target.id + '"]')
        if (customChartExporter && r && !r.error) {
          await customChartExporter(cardPlotEl, r.chartRows || r.rows, r.fields, target.cfg, fmt, selfLabel(target), bg)
        } else if (cardPlotEl) {
          await exportChart(cardPlotEl, fmt, selfLabel(target), bg)
        }
        break
      }

      case 'export':
      case 'sql':
      case 'dbt':
      case 'python':
      case 'markdown':
      case 'json':
        if (name === 'export') lastTriggerEl = el
        openExport((name === 'export' ? 'sql' : name) as ExportMode)
        break

      case 'dbt-file':
        dbtFileIndex = Number(arg) || 0
        openExport('dbt')
        break

      case 'share-link':
        await handleShareLink()
        break

      case 'cmd-palette':
        lastTriggerEl = el
        openCommandPalette()
        break

      case 'cmd-jump':
        closeModal()
        choose(arg)
        break

      case 'cmd-col':
        closeModal()
        choose(arg, false, 'Lineage')
        trace = traceColumnLineage(graph, results, arg, parts.slice(2).join(':'))
        applyLens('lineage')
        inspect()
        break

      case 'shortcuts':
        lastTriggerEl = el
        openShortcutsModal()
        break

      case 'approve-shared-sql':
        pendingSharedSQLRun = false
        closeModal()
        run()
        break

      case 'hide-modal':
        closeModal()
        break

      case 'copy':
      case 'copy-node': {
        const txt = exportContent(name === 'copy-node' ? 'sql' : exportMode, name === 'copy-node').content
        await clipboard(txt)
        break
      }

      case 'download': {
        const out = exportContent(exportMode)
        download(new Blob([out.content], { type: 'text/plain;charset=utf-8' }), out.filename)
        break
      }
    }
  }

  async function upload(f: File) {
    if (!/\.(parquet|csv|json|ndjson)$/i.test(f.name)) {
      throw Error('Choose a CSV, Parquet, JSON, or NDJSON file.')
    }
    if (portable && /\.parquet$/i.test(f.name)) {
      throw Error('Parquet requires the DuckDB-WASM build.')
    }
    if (!f.size || f.size > (portable ? 12 : 150) * 1024 * 1024) {
      throw Error('Choose a nonempty file under ' + (portable ? '12' : '150') + ' MiB.')
    }
    const key = 'file_' + ++counter
    const format = /\.parquet$/i.test(f.name) ? 'parquet' : /\.(json|ndjson)$/i.test(f.name) ? 'json' : 'csv'
    tables[key] = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), format }
    const target = graph.find(n => n.id === replaceId)
    if (target) {
      update(() => {
        target.cfg.dataset = key
        target.label = f.name
      })
    } else {
      add('source', '', undefined, key)
    }
    replaceId = ''
  }

  async function importPipelineFile(f: File) {
    const text = await f.text()
    const payload = validatePipelinePayload(JSON.parse(text))
    saveHistory()
    if (payload.scenarioId) {
      activeScenario = getScenario(payload.scenarioId)
      tables = { ...activeScenario.tables(), ...tables }
    }
    projectTitle = payload.title
    graph = payload.steps
    fold = false
    selected = graph[0]?.id || ''
    baseline = null
    trace = null
    const titleEl = $('#project-title')
    if (titleEl) titleEl.textContent = projectTitle
    persistWorkspace()
    renderGraph()
    inspect()
    fit()
    run()
    notice('Imported pipeline "' + payload.title + '" (' + graph.length + ' nodes)')
  }

  app.addEventListener(
    'input',
    event => {
      const el = event.target as HTMLInputElement
      if (el.dataset.gridSearch !== undefined) {
        gridSearch = el.value
        clearTimeout(searchTimer)
        searchTimer = window.setTimeout(() => void refreshGridRows(true), 120)
      }
    },
    { signal },
  )

  app.addEventListener(
    'change',
    event => {
      const el = event.target as HTMLInputElement | HTMLSelectElement
      if (el === file) {
        const f = (el as HTMLInputElement).files?.[0]
        if (f) void upload(f).catch(e => notice(message(e)))
        el.value = ''
        return
      }
      if (el === importJsonInput) {
        const f = (el as HTMLInputElement).files?.[0]
        if (f) void importPipelineFile(f).catch(e => notice(message(e)))
        el.value = ''
        return
      }
      if (el.dataset.studioBg !== undefined) {
        studioExportBg = el.value as ThemeMode | 'transparent'
        return
      }
      const s = active()
      if (!s) return

      if (el.dataset.rule) {
        const [idxStr, field] = el.dataset.rule.split(':')
        const idx = Number(idxStr)
        const rules = normalizeFilterRules(s.cfg).map(r => ({ ...r }))
        if (!rules[idx]) rules[idx] = { column: '', op: '=', value: '' }
        ;(rules[idx] as Record<string, string>)[field] = el.value
        update(() => {
          s.cfg = { ...s.cfg, rules, column: rules[0].column, op: rules[0].op, value: rules[0].value }
        })
        return
      }
      if (el.dataset.jkey) {
        const [idxStr, side] = el.dataset.jkey.split(':')
        const idx = Number(idxStr)
        const pairs = normalizeJoinKeys(s.cfg).map(p => ({ ...p }))
        if (!pairs[idx]) pairs[idx] = { left: '', right: '' }
        ;(pairs[idx] as Record<string, string>)[side] = el.value
        update(() => {
          s.cfg = { ...s.cfg, joinKeys: pairs, left: pairs[0].left, right: pairs[0].right }
        })
        return
      }
      if (el.dataset.metric) {
        const [idxStr, field] = el.dataset.metric.split(':')
        const idx = Number(idxStr)
        const metrics = normalizeAggMetrics(s.cfg).map(m => ({ ...m }))
        if (!metrics[idx]) metrics[idx] = { fn: 'SUM', column: '', alias: '' }
        ;(metrics[idx] as Record<string, string>)[field] = el.value
        if (field === 'fn' && el.value === 'COUNT') metrics[idx].column = ''
        if (field === 'fn' || field === 'column') {
          metrics[idx].alias = (metrics[idx].fn || 'sum').toLowerCase() + '_' + (metrics[idx].column || 'rows')
        }
        editConfig('metrics', metrics)
        return
      }
      if (el.dataset.sel) {
        const [idxStr, field] = el.dataset.sel.split(':')
        const idx = Number(idxStr)
        const cols = results[s.inputs[0]]?.fields.map(f => f.name) || []
        const list: SelectCol[] = (
          s.cfg.columns && s.cfg.columns.length
            ? s.cfg.columns
            : cols.map(col => ({ source: col, alias: col, cast: '', included: true }))
        ).map(c => ({ ...c }))
        if (list[idx]) {
          if (field === 'included') list[idx].included = (el as HTMLInputElement).checked
          else if (field === 'alias') list[idx].alias = el.value
          else if (field === 'cast') list[idx].cast = el.value
          editConfig('columns', list)
        }
        return
      }
      if (el.dataset.sort) {
        const [, field] = el.dataset.sort.split(':')
        const list = (s.cfg.sortBy && s.cfg.sortBy.length ? s.cfg.sortBy : [{ column: '', dir: 'DESC' as const }]).map(x => ({ ...x }))
        if (field === 'column') list[0].column = el.value
        else list[0].dir = el.value === 'ASC' ? 'ASC' : 'DESC'
        editConfig('sortBy', list)
        return
      }
      if (el.dataset.cfg) {
        const val =
          el.type === 'checkbox'
            ? (el as HTMLInputElement).checked
            : el.type === 'number'
              ? clamp(+el.value || 0, el.dataset.cfg === 'offset' ? 0 : 1, el.dataset.cfg === 'limit' && s.kind === 'chart' ? 200 : 50000)
              : el.value
        editConfig(el.dataset.cfg, val)
      }
    },
    { signal },
  )

  app.addEventListener(
    'click',
    event => {
      const target = event.target as HTMLElement
      const el = target.closest<HTMLElement>('[data-act]')
      if (target === modal) closeModal()
      if (!target.closest('#popover') || el) pop.hidden = true
      const id = target.closest<HTMLElement>('[data-id]')?.dataset.id
      if (id && id !== selected && el) choose(id)
      if (el) void action(el.dataset.act!, el, event).catch(e => notice(message(e)))
    },
    { signal },
  )

  app.addEventListener(
    'dblclick',
    event => {
      const path = (event.target as Element).closest<SVGElement>('[data-disconnect]')?.dataset.disconnect
      if (path) {
        const [id, i] = path.split(':')
        removeWire(id, +i)
      }
    },
    { signal },
  )

  type Drag = {
    type: 'move' | 'pan' | 'wire' | 'resize' | 'minimap'
    sx: number
    sy: number
    ox: number
    oy: number
    id: string
    start?: Step[]
    dragged?: boolean
  }
  let drag: Drag | undefined

  function panToMinimapPoint(clientX: number, clientY: number) {
    const svg = $('#minimap')?.querySelector('svg')
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    const minX = Number(svg.dataset.mmMinx || 0)
    const minY = Number(svg.dataset.mmMiny || 0)
    const sc = Number(svg.dataset.mmScale || 1)
    const ox = Number(svg.dataset.mmOx || 0)
    const oy = Number(svg.dataset.mmOy || 0)
    const wx = minX + (clientX - rect.left - ox) / sc
    const wy = minY + (clientY - rect.top - oy) / sc
    tx = (stage.clientWidth || 1200) / 2 - wx * zoom
    ty = (stage.clientHeight || 420) / 2 - wy * zoom
    transform()
  }

  app.addEventListener(
    'pointerdown',
    e => {
      if (e.button !== 0 && e.button !== 1) return
      const el = e.target as HTMLElement
      if (!el.closest('#popover')) pop.hidden = true
      if (el.closest('#minimap')) {
        panToMinimapPoint(e.clientX, e.clientY)
        drag = { type: 'minimap', sx: e.clientX, sy: e.clientY, ox: tx, oy: ty, id: '' }
        e.preventDefault()
        app.setPointerCapture(e.pointerId)
        return
      }
      const target = el.closest<HTMLElement>('[data-id]')
      const id = target?.dataset.id || ''
      const port = el.closest<HTMLElement>('[data-port]')
      const base = { sx: e.clientX, sy: e.clientY, ox: tx, oy: ty, id }
      if (el.closest('.resizer')) drag = { ...base, type: 'resize', oy: size }
      else if (!stage.contains(el)) return
      else if (port?.dataset.port === 'out') drag = { ...base, type: 'wire' }
      else if (el.closest('button,input,select,textarea,.toolbar,.zoom,.stage-note,.edge-wrap,[data-disconnect]')) return
      else if (id && e.button === 0) {
        if (el.closest('.plot')) {
          choose(id)
          return
        }
        const n = graph.find(s => s.id === id)!
        drag = { ...base, type: 'move', ox: n.x, oy: n.y, start: previous() }
      } else {
        drag = { ...base, type: 'pan' }
      }
      e.preventDefault()
      app.setPointerCapture(e.pointerId)
    },
    { signal },
  )

  app.addEventListener(
    'pointermove',
    e => {
      if (!drag) return
      const d = drag
      const dx = e.clientX - d.sx
      const dy = e.clientY - d.sy
      if (Math.abs(dx) + Math.abs(dy) > 3) d.dragged = true
      if (d.type === 'minimap') {
        panToMinimapPoint(e.clientX, e.clientY)
        return
      }
      if (d.type === 'resize') {
        size = clamp(d.oy - dy, 180, (app.clientHeight || 756) - 195)
        panel.style.height = size + 'px'
        savePrefs({ drawerSize: Math.round(size) })
      }
      if (d.type === 'pan') {
        tx = d.ox + dx
        ty = d.oy + dy
        transform()
      }
      if (d.type === 'move' && d.dragged) {
        const s = graph.find(n => n.id === d.id)!
        s.x = d.ox + dx / zoom
        s.y = d.oy + dy / zoom
        const n = canvasSteps().find(n => n.id === d.id)!
        const cardEl = $('[data-id="' + d.id + '"]')
        cardEl.style.left = safeCoord(n.x) + 'px'
        cardEl.style.top = safeCoord(n.y) + 'px'
        $('#lines').innerHTML = wires(graph, results, fold, selected, { lens, trace, scenario: activeScenario, zoom })
        updateMinimap()
      }
      if (d.type === 'wire') {
        const s = canvasSteps().find(n => n.id === d.id)!
        $('#live-wire').setAttribute('d', spline(anchor(s, 'out'), point(e.clientX, e.clientY)))
        stage.classList.add('wiring')
      }
    },
    { signal },
  )

  function finish(e: PointerEvent) {
    if (!drag) return
    const d = drag
    drag = undefined
    stage.classList.remove('wiring')
    if (app.hasPointerCapture(e.pointerId)) app.releasePointerCapture(e.pointerId)
    if (d.type === 'wire') {
      $('#live-wire')?.removeAttribute('d')
      const port = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-port="in"]')
      const id = port?.closest<HTMLElement>('[data-id]')?.dataset.id
      if (id) attach(d.id, id, Number(port?.dataset.slot))
      else if (e.type !== 'pointercancel') notice('Drag the output onto an input port.')
    } else if (d.type === 'move') {
      if (d.dragged) {
        saveHistory(d.start)
        persistWorkspace()
      } else {
        choose(d.id, graph.find(s => s.id === d.id)?.kind !== 'source')
      }
      status()
    } else if (d.type === 'pan' && !d.dragged) {
      choose('')
    }
  }

  app.addEventListener('pointerup', finish, { signal })
  app.addEventListener('pointercancel', finish, { signal })

  stage.addEventListener(
    'wheel',
    e => {
      if ((e.target as HTMLElement).closest('.toolbar')) return
      e.preventDefault()
      const rect = stage.getBoundingClientRect()
      scale(zoom * Math.exp(-e.deltaY * 0.0013), e.clientX - rect.left, e.clientY - rect.top)
    },
    { passive: false, signal },
  )

  app.addEventListener(
    'dragstart',
    e => {
      const kind = (e.target as HTMLElement).closest<HTMLElement>('[draggable]')?.dataset.act?.split(':')[1]
      if (kind) e.dataTransfer?.setData('application/x-flowsql', kind)
    },
    { signal },
  )
  stage.addEventListener('dragover', e => e.preventDefault(), { signal })
  stage.addEventListener(
    'drop',
    e => {
      e.preventDefault()
      const kind = e.dataTransfer?.getData('application/x-flowsql') as Kind
      const f = e.dataTransfer?.files[0]
      if (f) {
        replaceId = ''
        void upload(f).catch(err => notice(message(err)))
      } else if (kind && Object.hasOwn(labels, kind)) {
        add(kind, '', point(e.clientX, e.clientY))
      }
    },
    { signal },
  )

  // Accessible keyboard handling (Command Palette, Tabs Arrow Nav, Splitter Resize, DAG Shortcuts)
  window.addEventListener(
    'keydown',
    e => {
      const el = e.target as HTMLElement
      if (e.key === 'Escape') {
        if (!modal.hidden) closeModal()
        else if (!pop.hidden) pop.hidden = true
        else if (trace) {
          trace = null
          if (lens === 'lineage') applyLens('health')
          else renderGraph()
          inspect()
        } else choose('')
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        lastTriggerEl = el
        openCommandPalette()
        return
      }
      if (el.matches('[data-sql-editor]') && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        const s = active()
        if (s) editConfig('query', (el as HTMLTextAreaElement).value)
        return
      }
      if (el.matches('#rename-input') && e.key === 'Enter') {
        e.preventDefault()
        const btn = modal.querySelector<HTMLElement>('[data-act="rename-save"]')
        btn?.click()
        return
      }
      // Keyboard-accessible inspector splitter
      if (el.matches('.resizer') && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault()
        size = clamp(size + (e.key === 'ArrowUp' ? 28 : -28), 180, (app.clientHeight || 756) - 195)
        panel.style.height = size + 'px'
        savePrefs({ drawerSize: Math.round(size) })
        return
      }
      // WAI-ARIA Tablist ArrowLeft / ArrowRight navigation
      if (el.matches('[role="tab"]') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const list = Array.from(el.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]') || [])
        const idx = list.indexOf(el)
        if (idx >= 0 && list.length > 1) {
          e.preventDefault()
          const next = list[(idx + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length]
          next.click()
          next.focus()
        }
        return
      }
      if (el.matches('input,select,textarea')) {
        if (e.key === 'Enter' && !el.matches('textarea') && !el.matches('#cmd-input') && !el.matches('[data-grid-search]')) {
          el.blur()
        }
        return
      }
      if (!modal.hidden) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        undo(e.shiftKey)
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && active()) {
        e.preventDefault()
        duplicateSelected()
      } else if (e.shiftKey && e.key === 'Backspace' && active()) {
        e.preventDefault()
        remove(true)
      } else if (e.key === 'Delete' && active()) {
        remove(false)
      } else if (e.key === '0') {
        fit()
      } else if (e.key.toLowerCase() === 'l') {
        update(() => {
          fold = false
          graph = autoLayout(graph, 'LR')
        }, 0)
        raf(fit)
        notice('Applied Sugiyama LR auto-layout.')
      } else if (e.key === '?') {
        lastTriggerEl = el
        openShortcutsModal()
      } else if (e.key === 'Enter' && el.matches('.node')) {
        choose(el.dataset.id!, true)
      }
    },
    { signal },
  )

  window.addEventListener(
    'resize',
    () => {
      inspect()
      fit()
    },
    { signal },
  )

  // Hydrate initial state: prefer URL #flow=... share hash, else default scenario (keep saved workspace opt-in/seamless)
  async function boot() {
    applyTheme(theme)
    applyLens(lens)
    const hash = typeof location !== 'undefined' ? location.hash : ''
    if (hash && hash.includes('#flow=')) {
      try {
        const shared = await decodeShareHash(hash)
        if (shared) {
          if (shared.scenarioId) {
            activeScenario = getScenario(shared.scenarioId)
            tables = activeScenario.tables()
          }
          projectTitle = shared.title
          graph = shared.steps
          fold = false
          selected = graph[0]?.id || ''
          const titleEl = $('#project-title')
          if (titleEl) titleEl.textContent = projectTitle
          if (hasCustomSQL(graph)) {
            pendingSharedSQLRun = true
            renderGraph()
            inspect()
            fit()
            modal.hidden = false
            modal.innerHTML =
              '<section class="dialog small-dialog" role="dialog" aria-modal="true" aria-label="Review shared Custom SQL">' +
              '<header><strong>Shared Pipeline Contains Custom SQL</strong>' +
              button('hide-modal', 'close', 'Close') +
              '</header><div class="small-body"><p>This shared URL includes one or more sandboxed Custom SQL nodes. Review the queries before executing.</p></div>' +
              '<footer><span></span>' +
              button('hide-modal', '', 'Inspect Only', 'Inspect Only', 'secondary') +
              button('approve-shared-sql', 'play', 'Approve and Run Pipeline', 'Run Pipeline', 'primary') +
              '</footer></section>'
            return
          }
          renderGraph()
          inspect()
          fit()
          run()
          notice('Loaded shared pipeline "' + shared.title + '"')
          return
        }
      } catch (e) {
        notice('Could not decode shared link: ' + message(e))
      }
    } else {
      // Optionally keep localStorage restoration clean only when user explicitly edited previously —
      // On clean fresh load, Revenue Bug Hunt starts deterministically so demos & tests always start cleanly.
      void loadWorkspaceFromStorage
    }
    renderGraph()
    inspect()
    fit()
    run()
  }

  void boot()

  return () => {
    disposed = true
    abort.abort()
    clearTimeout(timer)
    clearTimeout(searchTimer)
    clearTimeout(toastTimer)
    disposers.forEach(fn => fn())
    if (studioChartDisposer) studioChartDisposer()
    void session?.close()
  }
}
