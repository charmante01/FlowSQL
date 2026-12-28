/** Visual DAG canvas renderer: 11 node cards, semantic zoom, 4 Canvas Lenses, edge midpoint + splice, ancestry dimming, and interactive minimap. */
import type { Kind, Results, Step } from './core.ts'
import {
  isValidKind,
  maxInputs,
  need,
  normalizeAggGroups,
  normalizeAggMetrics,
  normalizeFilterRules,
  normalizeJoinKeys,
  resolveChart,
  rounded,
  selfLabel,
} from './core.ts'
import type { Scenario } from './demo.ts'
import { kindGroups, labels } from './demo.ts'
import { stepDimensions } from './layout.ts'
import type { ColumnTrace } from './lineage.ts'
import { relatedNodes } from './lineage.ts'
import type { CanvasLens } from './view.ts'
import { button, esc, formatMetric, icon, initials, number, safeCoord } from './view.ts'

export type CanvasContext = {
  lens?: CanvasLens
  trace?: ColumnTrace | null
  scenario?: Scenario
  zoom?: number
}

export function cardSize(step: Step) {
  return stepDimensions(step)
}

export function visibleSteps(steps: Step[], fold: boolean, scenario?: Scenario): Step[] {
  if (!fold) return steps
  const fc = scenario?.fold || (steps.some(s => s.id === 'enrich') && steps.some(s => s.id === 'customers')
    ? {
        hiddenIds: ['enrich', 'customers'],
        shiftId: 'orders',
        shiftX: 370,
        bridgeTarget: 'join',
        bridgeFrom: 'enrich',
        bridgeTo: 'orders',
        expandLabel: 'Customers',
      }
    : undefined)
  if (!fc) return steps
  if (!fc.hiddenIds.every(id => steps.some(s => s.id === id))) return steps
  return steps
    .filter(s => !fc.hiddenIds.includes(s.id))
    .map(s => {
      if (s.id === fc.shiftId) return { ...s, x: s.x + fc.shiftX }
      if (s.id === fc.bridgeTarget) {
        return { ...s, inputs: s.inputs.map(id => (id === fc.bridgeFrom ? fc.bridgeTo : id)) }
      }
      return s
    })
}

export function anchor(step: Step, side: 'in' | 'out', port = 0) {
  const { w, h } = cardSize(step)
  const slots = maxInputs(step.kind)
  const yRatio = side === 'in' && slots === 2 ? (port === 0 ? 0.34 : 0.72) : 0.5
  return { x: safeCoord(step.x) + (side === 'out' ? w : 0), y: safeCoord(step.y) + h * yRatio }
}

export function spline(a: { x: number; y: number }, b: { x: number; y: number }) {
  const delta = Math.max(48, Math.abs(b.x - a.x) * 0.48)
  return (
    'M ' +
    safeCoord(a.x) +
    ' ' +
    safeCoord(a.y) +
    ' C ' +
    safeCoord(a.x + delta) +
    ' ' +
    safeCoord(a.y) +
    ', ' +
    safeCoord(b.x - delta) +
    ' ' +
    safeCoord(b.y) +
    ', ' +
    safeCoord(b.x) +
    ' ' +
    safeCoord(b.y)
  )
}

function timingBucket(ms?: number, cached?: boolean): string {
  if (cached || ms === 0) return 'cached'
  if (ms == null) return ''
  if (ms < 15) return 'fast'
  if (ms < 80) return 'med'
  return 'slow'
}

export function wires(
  steps: Step[],
  results: Results,
  fold: boolean,
  selected = '',
  ctx: CanvasContext = {},
) {
  const nodes = visibleSteps(steps, fold, ctx.scenario)
  const lens = ctx.lens || 'health'
  const trace = ctx.trace
  const rel = selected ? relatedNodes(nodes, selected) : null
  const activeSet = rel ? new Set([selected, ...rel.ancestors, ...rel.descendants]) : null

  let paths = ''
  let tags = ''
  for (const end of nodes) {
    end.inputs.forEach((src, slot) => {
      const start = nodes.find(s => s.id === src)
      if (!start) return
      const a = anchor(start, 'out')
      const b = anchor(end, 'in', slot)
      const path = spline(a, b)
      const bridgedId =
        fold && ctx.scenario?.fold && src === ctx.scenario.fold.bridgeTo && end.id === ctx.scenario.fold.bridgeTarget
          ? ctx.scenario.fold.bridgeFrom
          : fold && src === 'orders' && end.id === 'join' && results.enrich
            ? 'enrich'
            : src
      const source = results[bridgedId]
      const target = results[end.id]
      const alert = source?.alerts.find(d => d.kind === 'fan' || d.kind === 'chasm') || source?.alerts[0]
      const isDanger = !!alert && (alert.kind === 'fan' || alert.kind === 'chasm' || alert.kind === 'empty' || alert.kind === 'null_key')

      let dim = false
      let focusWire = false
      if (trace) {
        const hit = trace.edges.some(e => e.from === src && e.to === end.id)
        focusWire = hit
        dim = !hit
      } else if (activeSet) {
        const hit = activeSet.has(src) && activeSet.has(end.id)
        focusWire = hit
        dim = !hit
      }

      const cls = [isDanger ? 'danger' : '', focusWire ? 'focus' : '', dim ? 'dim' : ''].filter(Boolean).join(' ')
      const rowText = source?.error ? 'Error' : source ? number(source.count) + ' rows' : '…'
      let extraBadge = ''
      if (lens === 'delta' && source && target && !source.error && !target.error && source.count > 0 && slot === 0) {
        const deltaPct = rounded(((target.count - source.count) * 100) / source.count)
        if (deltaPct !== 0) {
          extraBadge = '<b class="delta-pill">' + (deltaPct > 0 ? '+' : '') + deltaPct + '%</b>'
        }
      } else if (alert) {
        extraBadge = '<b>' + icon('warning', 11) + esc(alert.text) + '</b>'
      }

      const pathId = esc(end.id) + ':' + slot
      const midX = safeCoord((a.x + b.x) / 2)
      const midY = safeCoord((a.y + b.y) / 2)
      paths +=
        '<path class="wire ' +
        cls +
        '" d="' +
        path +
        '"/><path class="hit" data-disconnect="' +
        pathId +
        '" d="' +
        path +
        '"><title>Double-click to disconnect</title></path>'

      tags +=
        '<div class="edge-wrap ' +
        (dim ? 'dim' : '') +
        '" style="left:' +
        midX +
        'px;top:' +
        midY +
        'px">' +
        '<button type="button" class="edge-label num ' +
        (isDanger ? 'danger' : '') +
        '" data-act="edge:' +
        pathId +
        '" title="Inspect connection · double-click wire to disconnect">' +
        esc(rowText) +
        extraBadge +
        '</button>' +
        '<button type="button" class="edge-plus" data-act="splice:' +
        pathId +
        '" title="Insert transformation node on this wire" aria-label="Insert node between ' +
        esc(start.label) +
        ' and ' +
        esc(end.label) +
        '">' +
        icon('plus', 11) +
        '</button>' +
        '</div>'
    })
  }
  return '<svg class="wires" width="1" height="1">' + paths + '<path id="live-wire"/></svg>' + tags
}

export function card(
  step: Step,
  selected: string,
  results: Results,
  fold: boolean,
  ctx: CanvasContext = {},
) {
  const s = step
  const safeKind: Kind = isValidKind(s.kind) ? s.kind : 'source'
  const c = s.cfg
  const res = results[s.id]
  const { w, h } = cardSize(s)
  const alert = res?.alerts[0]
  const isChart = safeKind === 'chart'
  const label = safeKind === 'join' && s.id !== 'enrich' && s.label === 'Left Join' ? (c.mode || 'LEFT') + ' JOIN' : selfLabel(s)
  const lens = ctx.lens || 'health'
  const trace = ctx.trace
  const zoom = ctx.zoom ?? 1
  const compactLod = zoom < 0.48

  let dim = false
  let lineageBadge = ''
  if (trace) {
    const hits = trace.nodes[s.id]
    if (!hits || !hits.length) dim = true
    else {
      lineageBadge = hits
        .slice(0, 2)
        .map(
          hit =>
            '<span class="cll-pill cll-' +
            esc(hit.evolution) +
            '" title="' +
            esc(hit.formula || hit.column) +
            '">' +
            esc(hit.evolution) +
            ' · ' +
            esc(hit.column) +
            '</span>',
        )
        .join('')
    }
  } else if (selected && selected !== s.id && ctx.scenario !== undefined) {
    // Softly dim unrelated branches when inspecting a node
    // (computed by caller via data-dim or directly if steps available; kept subtle via class)
  }

  let body = ''
  const line = (k: string, v: string) =>
    '<div class="kv"><span>' + esc(k) + '</span><strong title="' + esc(v) + '">' + esc(v) + '</strong></div>'

  if (res?.error) {
    body = '<div class="node-error">' + icon('warning', 14) + '<span>' + esc(res.error.slice(0, 86)) + '</span></div>'
  } else if (isChart) {
    const p = resolveChart(c, res?.fields || [])
    const total = (res?.chartRows || []).reduce((sum, d) => sum + Number(d[p.y] || 0), 0)
    const formattedTotal = formatMetric(total, p.format, p.currency, false)
    body =
      '<div class="plot" data-chart="' +
      esc(s.id) +
      '"></div><div class="chart-bottom"><span class="num">' +
      esc(formattedTotal) +
      ' <small>total</small></span>' +
      button('studio:' + s.id, 'expand', 'Open Expanded Chart Studio', 'Studio', 'studio-btn') +
      button('save:svg', 'download', 'Export SVG', 'SVG') +
      button('save:png', 'download', 'Export PNG', 'PNG') +
      '</div>'
  } else if (compactLod) {
    body =
      '<div class="lod-summary num">' +
      (res ? number(res.count) + ' rows' : 'Pending') +
      (res?.joinStats ? ' · ' + esc(res.joinStats.cardinality) : '') +
      '</div>'
  } else {
    switch (safeKind) {
      case 'source': {
        const fields = res?.fields || []
        body =
          '<div class="source-count num"><b>' +
          number(res?.count || 0) +
          '</b> rows <i>·</i> ' +
          fields.length +
          ' cols</div><p class="source-field">' +
          icon('preview', 13) +
          esc(fields.slice(0, 3).map(f => f.name).join(', ')) +
          (fields.length > 3 ? ' …' : '') +
          '</p>'
        break
      }
      case 'join': {
        const pairs = normalizeJoinKeys(c)
        const keyStr = pairs.length ? pairs.map(p => (p.left || '–') + ' = ' + (p.right || '–')).join(', ') : '–'
        const cardBadge = res?.joinStats ? ' (' + res.joinStats.cardinality + ')' : ''
        body = line('Type', (c.mode || 'LEFT') + cardBadge) + line('On', keyStr)
        break
      }
      case 'dedup': {
        const keys = (c.keys || []).filter(Boolean)
        body = line('Keys', keys.length ? keys.join(', ') : 'All columns') + line('Order', c.orderBy ? c.orderBy + ' ' + (c.orderDir || 'ASC') : 'ORDER BY ALL')
        break
      }
      case 'aggregate': {
        const groups = normalizeAggGroups(c)
        const metrics = normalizeAggMetrics(c)
        body =
          line('Group by', groups.length ? groups.join(', ') : 'All rows') +
          line('Metrics', metrics.map(m => m.fn + '(' + (m.column || '*') + ')').join(', '))
        break
      }
      case 'select': {
        const kept = c.columns ? c.columns.filter(x => x.included !== false).length : res?.fields.length || 0
        const dropped = res?.droppedColumns?.length || c.drop?.length || 0
        body = line('Columns', kept + ' kept') + line('Dropped', dropped ? dropped + ' excluded' : 'None')
        break
      }
      case 'derive':
        body = line('Column', c.alias || 'New column') + line('SQL', c.expr || '–')
        break
      case 'sort': {
        const first = c.sortBy?.[0]
        body = line('Order', first?.column ? first.column + ' ' + (first.dir || 'DESC') : 'Natural') + line('Limit', c.limit ? String(c.limit) : 'All rows')
        break
      }
      case 'union':
        body = line('Mode', c.unionMode === 'DISTINCT' ? 'UNION BY NAME' : 'UNION ALL BY NAME') + line('Inputs', '2 branches')
        break
      case 'sql':
        body = line('Query', (c.query || 'SELECT * FROM input').replace(/\s+/g, ' ').slice(0, 44))
        break
      case 'filter': {
        const rules = normalizeFilterRules(c)
        const first = rules[0]
        body =
          line('Column', first?.column || 'Select a field') +
          line(
            rules.length > 1 ? rules.length + ' rules (' + (c.logic || 'AND') + ')' : 'Condition',
            first ? (first.op || '=') + ' ' + (first.value || '') : '–',
          )
        break
      }
    }
  }

  const timing = res?.durationMs != null ? (res.cached ? '0ms · cached' : res.durationMs + 'ms') : ''
  const tBucket = timingBucket(res?.durationMs, res?.cached)
  const cardChip = res?.joinStats
    ? '<span class="card-pill ' +
      (res.joinStats.cardinality === 'M:N' ? 'bad' : res.joinStats.cardinality === '1:N' ? 'warn' : 'ok') +
      '">' +
      esc(res.joinStats.cardinality) +
      '</span>'
    : ''

  let status = ''
  if (lens === 'timing' && res && !res.error) {
    status = '<span class="timing-pill ' + tBucket + '">' + icon('timer', 12) + esc(timing || '0ms') + '</span>'
  } else if (alert) {
    status = '<span class="amber">' + icon('warning', 13) + esc(alert.text) + '</span>'
  } else if (res?.error) {
    status = '<span class="amber">Check setup</span>'
  } else if (res) {
    status = '<span class="good num">' + icon('check', 13) + number(res.count) + ' rows</span>'
  } else {
    status = '<span>Running…</span>'
  }

  const fc = ctx.scenario?.fold
  const prep = fold && (fc ? s.id === fc.shiftId : s.id === 'orders')
  const expandText = fc?.expandLabel || 'Customers'
  const slots = maxInputs(safeKind)

  const ariaSummary =
    label +
    ', ' +
    labels[safeKind] +
    (res?.error ? ', error: ' + res.error : res ? ', ' + res.count + ' rows' : '') +
    (alert ? ', warning: ' + alert.text : '')

  const classes = [
    'node',
    safeKind,
    selected === s.id ? 'selected' : '',
    alert ? 'warn' : '',
    res?.error ? 'faulty' : '',
    dim ? 'dimmed' : '',
    lens === 'timing' && tBucket ? 'heat-' + tBucket : '',
    compactLod ? 'lod-compact' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    '<article tabindex="0" role="group"' +
    (selected === s.id ? ' aria-current="true"' : '') +
    ' aria-label="' +
    esc(ariaSummary) +
    '" data-id="' +
    esc(s.id) +
    '" class="' +
    classes +
    '" style="width:' +
    w +
    'px;height:' +
    h +
    'px;left:' +
    safeCoord(s.x) +
    'px;top:' +
    safeCoord(s.y) +
    'px">' +
    '<header>' +
    initials(s) +
    '<strong title="' +
    esc(label) +
    '">' +
    esc(label) +
    '</strong>' +
    cardChip +
    button('node-menu', 'dots', 'Node menu') +
    '</header>' +
    '<section>' +
    (lineageBadge ? '<div class="cll-strip">' + lineageBadge + '</div>' : '') +
    body +
    '</section>' +
    (!isChart
      ? '<footer>' +
        (prep ? button('expand', 'plus', 'Show hidden upstream branch', expandText, 'expand') : status) +
        (timing && lens !== 'timing' ? '<span class="time-tag num" title="Step execution time">' + esc(res?.cached ? 'cached' : res?.durationMs + 'ms') + '</span>' : '') +
        button('visualize', 'chart', 'Visualize ' + label, 'Visualize →', 'quick') +
        '</footer>'
      : '') +
    Array.from({ length: slots }, (_, i) => {
      const slotTitle =
        safeKind === 'join'
          ? (i === 0 ? 'Left' : 'Right') + ' input'
          : safeKind === 'union'
            ? 'Branch ' + (i + 1) + ' input'
            : safeKind === 'sql'
              ? i === 0
                ? 'Primary input ("input")'
                : 'Optional 2nd input ("right_input")'
              : 'Input'
      const optionalCls = i >= need(safeKind) ? ' optional' : ''
      return (
        '<button type="button" data-port="in" data-slot="' +
        i +
        '" title="' +
        esc(slotTitle) +
        '" aria-label="' +
        esc(slotTitle + ' on ' + label) +
        '" class="port in' +
        optionalCls +
        '" style="top:' +
        safeCoord(anchor(s, 'in', i).y - safeCoord(s.y)) +
        'px"></button>'
      )
    }).join('') +
    '<button type="button" data-port="out" class="port out" title="Connect output" aria-label="Connect output from ' +
    esc(label) +
    '" style="top:' +
    safeCoord(h / 2) +
    'px"></button></article>'
  )
}

/** Compact quick-add palette in the floating toolbar (most frequent operators); full 11-node catalog in Add Node menu. */
const quickPaletteKinds: Kind[] = ['source', 'filter', 'join', 'dedup', 'aggregate', 'select', 'derive', 'sort', 'sql', 'chart']

export function palette() {
  return quickPaletteKinds
    .map(
      k =>
        '<button type="button" class="palette-item ' +
        k +
        '" draggable="true" data-act="add:' +
        k +
        '" title="Add ' +
        labels[k] +
        ' (click or drag onto canvas)"><span class="mark ' +
        k +
        '">' +
        icon(k, 16) +
        '</span><span>' +
        labels[k] +
        '</span></button>',
    )
    .join('')
}

export function fullNodeMenu(actPrefix = 'add') {
  return kindGroups
    .map(
      g =>
        '<div class="pop-group"><div class="pop-title">' +
        esc(g.title) +
        '</div>' +
        g.kinds
          .map(
            k =>
              '<button type="button" class="pop-item" data-act="' +
              esc(actPrefix + ':' + k) +
              '"><span class="mark ' +
              k +
              '">' +
              icon(k, 15) +
              '</span><span>' +
              esc(labels[k]) +
              '</span></button>',
          )
          .join('') +
        '</div>',
    )
    .join('')
}

export function renderMinimap(
  steps: Step[],
  results: Results,
  selected: string,
  fold: boolean,
  viewport: { tx: number; ty: number; zoom: number; w: number; h: number },
  scenario?: Scenario,
) {
  const nodes = visibleSteps(steps, fold, scenario)
  if (!nodes.length) return ''
  const pad = 60
  const minX = Math.min(...nodes.map(n => safeCoord(n.x))) - pad
  const minY = Math.min(...nodes.map(n => safeCoord(n.y))) - pad
  const maxX = Math.max(...nodes.map(n => safeCoord(n.x) + cardSize(n).w)) + pad
  const maxY = Math.max(...nodes.map(n => safeCoord(n.y) + cardSize(n).h)) + pad
  const spanW = Math.max(200, maxX - minX)
  const spanH = Math.max(120, maxY - minY)

  const mw = 150
  const mh = 84
  const scale = Math.min(mw / spanW, mh / spanH)
  const ox = (mw - spanW * scale) / 2
  const oy = (mh - spanH * scale) / 2
  const mapX = (x: number) => ox + (x - minX) * scale
  const mapY = (y: number) => oy + (y - minY) * scale

  const edgeLines = nodes
    .flatMap(end =>
      end.inputs.map((src, slot) => {
        const start = nodes.find(n => n.id === src)
        if (!start) return ''
        const a = anchor(start, 'out')
        const b = anchor(end, 'in', slot)
        return (
          '<line x1="' +
          safeCoord(mapX(a.x)) +
          '" y1="' +
          safeCoord(mapY(a.y)) +
          '" x2="' +
          safeCoord(mapX(b.x)) +
          '" y2="' +
          safeCoord(mapY(b.y)) +
          '" class="mm-edge"/>'
        )
      }),
    )
    .join('')

  const rects = nodes
    .map(n => {
      const sz = cardSize(n)
      const r = results[n.id]
      const cls = r?.error ? 'mm-err' : r?.alerts.length ? 'mm-warn' : n.id === selected ? 'mm-sel' : 'mm-node'
      return (
        '<rect x="' +
        safeCoord(mapX(safeCoord(n.x))) +
        '" y="' +
        safeCoord(mapY(safeCoord(n.y))) +
        '" width="' +
        Math.max(4, safeCoord(sz.w * scale)) +
        '" height="' +
        Math.max(3, safeCoord(sz.h * scale)) +
        '" rx="2" class="' +
        cls +
        '"/>'
      )
    })
    .join('')

  // Viewport rectangle in world space
  const vx = -viewport.tx / viewport.zoom
  const vy = -viewport.ty / viewport.zoom
  const vw = viewport.w / viewport.zoom
  const vh = viewport.h / viewport.zoom
  const vpRect =
    '<rect class="mm-vp" x="' +
    safeCoord(mapX(vx)) +
    '" y="' +
    safeCoord(mapY(vy)) +
    '" width="' +
    Math.max(8, safeCoord(vw * scale)) +
    '" height="' +
    Math.max(8, safeCoord(vh * scale)) +
    '" rx="2"/>'

  return (
    '<svg viewBox="0 0 ' +
    mw +
    ' ' +
    mh +
    '" width="' +
    mw +
    '" height="' +
    mh +
    '" data-mm-minx="' +
    minX +
    '" data-mm-miny="' +
    minY +
    '" data-mm-scale="' +
    scale +
    '" data-mm-ox="' +
    ox +
    '" data-mm-oy="' +
    oy +
    '" aria-label="Pipeline minimap">' +
    edgeLines +
    rects +
    vpRect +
    '</svg>'
  )
}
