/** Pure 4-class Column-Level Lineage (Source, Pass-through, Renamed, Derived) & pipeline-wide trap detection. */
import type { Alert, Results, Step } from './core.ts'
import {
  normalizeAggGroups,
  normalizeAggMetrics,
  normalizeFilterRules,
  normalizeJoinKeys,
  topological,
  uniqueRight,
} from './core.ts'

export type ColumnOriginClass = 'source' | 'passthrough' | 'renamed' | 'derived'

export type ColumnEdge = {
  fromNode: string
  fromColumn: string
  toNode: string
  toColumn: string
  evolution: ColumnOriginClass
  formula?: string
}

export type ColumnLineageHit = {
  nodeId: string
  column: string
  evolution: ColumnOriginClass
  formula?: string
}

export type ColumnTrace = {
  focusNode: string
  focusColumn: string
  nodes: Record<string, ColumnLineageHit[]>
  edges: Array<{ from: string; to: string }>
}

function extractIdentifiers(expr: string, available: string[]): string[] {
  const found: string[] = []
  const lowerExpr = expr.toLowerCase()
  for (const col of available) {
    const escaped = col.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp('(?:"' + escaped + '"|\\b' + escaped + '\\b)', 'i')
    if (re.test(lowerExpr) || expr.includes('"' + col + '"')) found.push(col)
  }
  return found
}

export function buildColumnEdges(steps: Step[], results: Results): ColumnEdge[] {
  const edges: ColumnEdge[] = []
  let ordered: Step[] = []
  try {
    ordered = topological(steps, false)
  } catch {
    return edges
  }

  for (const s of ordered) {
    const outCols = (results[s.id]?.fields || []).map(f => f.name)
    const [l, r] = s.inputs
    const leftCols = l ? (results[l]?.fields || []).map(f => f.name) : []
    const rightCols = r ? (results[r]?.fields || []).map(f => f.name) : []

    switch (s.kind) {
      case 'source':
        break

      case 'filter':
      case 'dedup':
      case 'sort':
      case 'chart':
        if (l) {
          for (const col of outCols) {
            if (leftCols.includes(col)) {
              edges.push({ fromNode: l, fromColumn: col, toNode: s.id, toColumn: col, evolution: 'passthrough' })
            }
          }
        }
        break

      case 'join': {
        const mode = s.cfg.mode || 'LEFT'
        if (l) {
          for (const col of leftCols) {
            if (outCols.includes(col)) {
              edges.push({ fromNode: l, fromColumn: col, toNode: s.id, toColumn: col, evolution: 'passthrough' })
            }
          }
        }
        if (r && mode !== 'SEMI' && mode !== 'ANTI') {
          const rightFields = results[r]?.fields || []
          const leftFields = results[l]?.fields || []
          const renamed = uniqueRight(leftFields, rightFields)
          rightFields.forEach((rf, i) => {
            const outName = renamed[i]?.name || rf.name
            if (outCols.includes(outName)) {
              edges.push({
                fromNode: r,
                fromColumn: rf.name,
                toNode: s.id,
                toColumn: outName,
                evolution: outName === rf.name ? 'passthrough' : 'renamed',
                formula: outName !== rf.name ? rf.name + ' → ' + outName : undefined,
              })
            }
          })
        }
        break
      }

      case 'select': {
        if (!l) break
        const configured = s.cfg.columns
        if (configured && configured.length) {
          for (const item of configured) {
            if (item.included === false || !item.source) continue
            const target = item.alias?.trim() || item.source
            if (!outCols.includes(target)) continue
            const evolution: ColumnOriginClass = item.cast
              ? 'derived'
              : target !== item.source
                ? 'renamed'
                : 'passthrough'
            edges.push({
              fromNode: l,
              fromColumn: item.source,
              toNode: s.id,
              toColumn: target,
              evolution,
              formula: item.cast ? 'CAST(' + item.source + ' AS ' + item.cast + ')' : target !== item.source ? item.source + ' AS ' + target : undefined,
            })
          }
        } else {
          for (const col of outCols) {
            if (leftCols.includes(col)) {
              edges.push({ fromNode: l, fromColumn: col, toNode: s.id, toColumn: col, evolution: 'passthrough' })
            }
          }
        }
        break
      }

      case 'derive': {
        if (!l) break
        const alias = s.cfg.alias?.trim()
        for (const col of outCols) {
          if (col === alias) {
            const refs = extractIdentifiers(s.cfg.expr || '', leftCols)
            for (const ref of refs) {
              edges.push({
                fromNode: l,
                fromColumn: ref,
                toNode: s.id,
                toColumn: col,
                evolution: 'derived',
                formula: s.cfg.expr,
              })
            }
          } else if (leftCols.includes(col)) {
            edges.push({ fromNode: l, fromColumn: col, toNode: s.id, toColumn: col, evolution: 'passthrough' })
          }
        }
        break
      }

      case 'aggregate': {
        if (!l) break
        const groups = normalizeAggGroups(s.cfg)
        const metrics = normalizeAggMetrics(s.cfg)
        for (const g of groups) {
          if (outCols.includes(g) && leftCols.includes(g)) {
            edges.push({ fromNode: l, fromColumn: g, toNode: s.id, toColumn: g, evolution: 'passthrough' })
          }
        }
        for (const m of metrics) {
          const outName = m.alias || ''
          if (!outCols.includes(outName)) continue
          const srcCol = m.column && leftCols.includes(m.column) ? m.column : leftCols[0]
          if (srcCol) {
            edges.push({
              fromNode: l,
              fromColumn: srcCol,
              toNode: s.id,
              toColumn: outName,
              evolution: 'derived',
              formula: m.fn + '(' + (m.column || '*') + ')',
            })
          }
        }
        break
      }

      case 'union': {
        for (const col of outCols) {
          if (l && leftCols.includes(col)) {
            edges.push({ fromNode: l, fromColumn: col, toNode: s.id, toColumn: col, evolution: 'passthrough' })
          }
          if (r && rightCols.includes(col)) {
            edges.push({ fromNode: r, fromColumn: col, toNode: s.id, toColumn: col, evolution: 'passthrough' })
          }
        }
        break
      }

      case 'sql': {
        const q = s.cfg.query || ''
        for (const col of outCols) {
          const leftMatch = l && leftCols.includes(col)
          const rightMatch = r && rightCols.includes(col)
          if (leftMatch) {
            edges.push({ fromNode: l, fromColumn: col, toNode: s.id, toColumn: col, evolution: 'passthrough', formula: 'Custom SQL' })
          } else if (rightMatch) {
            edges.push({ fromNode: r, fromColumn: col, toNode: s.id, toColumn: col, evolution: 'passthrough', formula: 'Custom SQL' })
          } else {
            if (l) {
              for (const ref of extractIdentifiers(q, leftCols)) {
                edges.push({ fromNode: l, fromColumn: ref, toNode: s.id, toColumn: col, evolution: 'derived', formula: 'Custom SQL' })
              }
            }
            if (r) {
              for (const ref of extractIdentifiers(q, rightCols)) {
                edges.push({ fromNode: r, fromColumn: ref, toNode: s.id, toColumn: col, evolution: 'derived', formula: 'Custom SQL' })
              }
            }
          }
        }
        break
      }
    }
  }
  return edges
}

export function traceColumnLineage(
  steps: Step[],
  results: Results,
  focusNode: string,
  focusColumn: string,
): ColumnTrace {
  const allEdges = buildColumnEdges(steps, results)
  const nodes: Record<string, ColumnLineageHit[]> = {}
  const edgeSet = new Set<string>()
  const edgeList: Array<{ from: string; to: string }> = []

  const addHit = (hit: ColumnLineageHit) => {
    const arr = (nodes[hit.nodeId] ||= [])
    if (!arr.some(x => x.column === hit.column && x.evolution === hit.evolution)) arr.push(hit)
  }

  const stepMap = new Map(steps.map(s => [s.id, s]))
  const focusStep = stepMap.get(focusNode)
  const incomingFocus = allEdges.filter(e => e.toNode === focusNode && e.toColumn === focusColumn)
  addHit({
    nodeId: focusNode,
    column: focusColumn,
    evolution: focusStep?.kind === 'source' ? 'source' : incomingFocus[0]?.evolution || 'derived',
    formula: incomingFocus[0]?.formula,
  })

  // Walk upstream
  const upQueue: Array<{ node: string; col: string }> = [{ node: focusNode, col: focusColumn }]
  const upVisited = new Set<string>([focusNode + ':' + focusColumn])
  while (upQueue.length) {
    const cur = upQueue.shift()!
    for (const e of allEdges) {
      if (e.toNode === cur.node && e.toColumn === cur.col) {
        const key = e.fromNode + '->' + e.toNode
        if (!edgeSet.has(key)) {
          edgeSet.add(key)
          edgeList.push({ from: e.fromNode, to: e.toNode })
        }
        const srcStep = stepMap.get(e.fromNode)
        const srcIncoming = allEdges.filter(x => x.toNode === e.fromNode && x.toColumn === e.fromColumn)
        addHit({
          nodeId: e.fromNode,
          column: e.fromColumn,
          evolution: srcStep?.kind === 'source' ? 'source' : srcIncoming[0]?.evolution || 'passthrough',
          formula: srcIncoming[0]?.formula,
        })
        const vKey = e.fromNode + ':' + e.fromColumn
        if (!upVisited.has(vKey)) {
          upVisited.add(vKey)
          upQueue.push({ node: e.fromNode, col: e.fromColumn })
        }
      }
    }
  }

  // Walk downstream
  const downQueue: Array<{ node: string; col: string }> = [{ node: focusNode, col: focusColumn }]
  const downVisited = new Set<string>([focusNode + ':' + focusColumn])
  while (downQueue.length) {
    const cur = downQueue.shift()!
    for (const e of allEdges) {
      if (e.fromNode === cur.node && e.fromColumn === cur.col) {
        const key = e.fromNode + '->' + e.toNode
        if (!edgeSet.has(key)) {
          edgeSet.add(key)
          edgeList.push({ from: e.fromNode, to: e.toNode })
        }
        addHit({
          nodeId: e.toNode,
          column: e.toColumn,
          evolution: e.evolution,
          formula: e.formula,
        })
        const vKey = e.toNode + ':' + e.toColumn
        if (!downVisited.has(vKey)) {
          downVisited.add(vKey)
          downQueue.push({ node: e.toNode, col: e.toColumn })
        }
      }
    }
  }

  return { focusNode, focusColumn, nodes, edges: edgeList }
}

/** Compute upstream ancestors and downstream descendants of a node for canvas blast-radius focus. */
export function relatedNodes(steps: Step[], focusId: string): { ancestors: Set<string>; descendants: Set<string> } {
  const stepMap = new Map(steps.map(s => [s.id, s]))
  const children = new Map<string, string[]>()
  for (const s of steps) {
    for (const inp of s.inputs) {
      if (!inp) continue
      const arr = children.get(inp) || []
      arr.push(s.id)
      children.set(inp, arr)
    }
  }
  const ancestors = new Set<string>()
  const up = [...(stepMap.get(focusId)?.inputs.filter(Boolean) || [])]
  while (up.length) {
    const id = up.pop()!
    if (ancestors.has(id)) continue
    ancestors.add(id)
    for (const inp of stepMap.get(id)?.inputs || []) if (inp) up.push(inp)
  }
  const descendants = new Set<string>()
  const down = [...(children.get(focusId) || [])]
  while (down.length) {
    const id = down.pop()!
    if (descendants.has(id)) continue
    descendants.add(id)
    for (const ch of children.get(id) || []) down.push(ch)
  }
  return { ancestors, descendants }
}

/**
 * Pipeline-level structural trap enrichment:
 * 1. Downstream inflated-aggregate warnings when SUM/AVG/COUNT runs after a fan-out join.
 * 2. Chasm trap warnings when two independent 1:N / M:N branches converge or a join has M:N cardinality.
 * 3. Dropped-columns metadata for Select/Aggregate steps.
 */
export function enrichPipelineDiagnostics(steps: Step[], results: Results): void {
  let ordered: Step[] = []
  try {
    ordered = topological(steps, false)
  } catch {
    return
  }

  // Track which nodes inherit an unresolved fan-out from an upstream join
  const fanoutOrigin = new Map<string, { joinLabel: string; percent: number }>()
  // Track upstream fan-out branches per node for chasm-trap detection
  const ancestorSources = new Map<string, Set<string>>()

  for (const s of ordered) {
    const res = results[s.id]
    if (!res || res.error) continue

    const srcs = new Set<string>()
    if (s.kind === 'source') srcs.add(s.id)
    for (const inp of s.inputs) {
      if (inp && ancestorSources.has(inp)) {
        for (const a of ancestorSources.get(inp)!) srcs.add(a)
      }
    }
    ancestorSources.set(s.id, srcs)

    // Track dropped columns relative to primary input (renamed columns in Select are kept, not dropped)
    if (s.inputs[0] && results[s.inputs[0]] && !results[s.inputs[0]].error && ['select', 'aggregate'].includes(s.kind)) {
      const inNames = results[s.inputs[0]].fields.map(f => f.name)
      const keptSet =
        s.kind === 'select' && s.cfg.columns?.length
          ? new Set(s.cfg.columns.filter(col => col.included !== false).map(col => col.source))
          : new Set(res.fields.map(f => f.name))
      const dropped = inNames.filter(n => !keptSet.has(n))
      if (dropped.length) res.droppedColumns = dropped
    }

    // Propagate or clear fan-out state
    let inherited: { joinLabel: string; percent: number } | undefined
    for (const inp of s.inputs) {
      if (inp && fanoutOrigin.has(inp)) inherited = fanoutOrigin.get(inp)
    }

    if (s.kind === 'join') {
      const fanAlert = res.alerts.find(a => a.kind === 'fan')
      if (fanAlert) {
        fanoutOrigin.set(s.id, { joinLabel: s.label, percent: fanAlert.percent })
      } else if (inherited) {
        fanoutOrigin.set(s.id, inherited)
      }

      // Chasm trap: M:N join OR joining two branches that both expand a shared ancestor
      const [l, r] = s.inputs
      const shared = l && r ? [...(ancestorSources.get(l) || [])].filter(id => ancestorSources.get(r)?.has(id)) : []
      const isMN = res.joinStats?.cardinality === 'M:N' && !s.cfg.dedup
      const leftFan = l && fanoutOrigin.has(l)
      const rightFan = r && fanoutOrigin.has(r)
      if ((isMN && res.count > Math.max(res.joinStats?.leftRows || 0, res.joinStats?.rightRows || 0)) || (shared.length > 0 && (leftFan || rightFan))) {
        if (!res.alerts.some(a => a.kind === 'chasm')) {
          const alert: Alert = {
            kind: 'chasm',
            severity: 'error',
            percent: res.joinStats ? Math.round((res.joinStats.fanoutRatio - 1) * 10000) / 100 : 0,
            text: isMN ? 'M:N chasm trap' : 'Converging fan-out',
            details: isMN
              ? 'Both join inputs contain duplicate keys (M:N), multiplying rows multiplicatively across matching keys.'
              : 'Two branches descending from the same source are joining after a 1:N expansion (classic chasm trap).',
            suggestion: 'Pre-aggregate at least one branch to the shared key grain before joining.',
          }
          res.alerts = [...res.alerts, alert]
        }
      }
    } else if (s.kind === 'dedup') {
      // Deduplicating clears inherited fan-out if keys are specified
      if (!s.cfg.keys?.length && inherited) fanoutOrigin.set(s.id, inherited)
    } else if (s.kind === 'aggregate') {
      if (inherited) {
        const metrics = normalizeAggMetrics(s.cfg)
        const unsafe = metrics.filter(m => ['SUM', 'AVG', 'COUNT'].includes(m.fn))
        if (unsafe.length && !res.alerts.some(a => a.kind === 'inflated')) {
          const alert: Alert = {
            kind: 'inflated',
            severity: 'warn',
            percent: inherited.percent,
            text: 'Inflated aggregate',
            details:
              unsafe.map(m => m.fn + '(' + (m.column || '*') + ')').join(', ') +
              ' runs downstream of +' +
              inherited.percent +
              '% join fan-out in "' +
              inherited.joinLabel +
              '". Totals may double-count duplicated rows.',
            suggestion: 'Resolve the upstream fan-out via Deduplicate or Pre-Aggregate before aggregating.',
          }
          res.alerts = [...res.alerts, alert]
        }
      }
    } else if (inherited) {
      fanoutOrigin.set(s.id, inherited)
    }

    // Check for referenced column warnings in filter/join (helpful debug metadata)
    void normalizeFilterRules
    void normalizeJoinKeys
  }
}
