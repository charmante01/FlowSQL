/** Progressive Before/After Pipeline Snapshot & Diffing Engine (Row Counts, Schema, Alerts, Metrics). */
import type { Results, Step } from './core.ts'
import { isNumber, rounded, selfLabel } from './core.ts'

export type NodeSnapshot = {
  id: string
  label: string
  count: number
  alertCount: number
  alertTexts: string[]
  columns: Array<{ name: string; type: string; nulls: number; distinct: number; mean?: number | null }>
  metricTotals: Record<string, number>
}

export type PipelineSnapshot = {
  label: string
  capturedAt: string
  nodes: Record<string, NodeSnapshot>
}

export type NodeDiff = {
  id: string
  label: string
  beforeCount: number
  afterCount: number
  rowDelta: number
  rowDeltaPct: number
  addedColumns: string[]
  removedColumns: string[]
  retypedColumns: Array<{ name: string; before: string; after: string }>
  resolvedAlerts: string[]
  newAlerts: string[]
  metricShifts: Array<{ name: string; before: number; after: number; delta: number; deltaPct: number }>
  changed: boolean
}

export function captureSnapshot(steps: Step[], results: Results, label = 'Baseline'): PipelineSnapshot {
  const nodes: Record<string, NodeSnapshot> = {}
  for (const s of steps) {
    const r = results[s.id]
    if (!r || r.error) continue
    const metricTotals: Record<string, number> = {}
    const rows = r.chartRows || r.rows
    for (const f of r.fields) {
      if (isNumber(f.type) && !/(^id(?:_right\d*)?$|_id(?:_right\d*)?$|^id_)/i.test(f.name)) {
        if (r.chartRows && r.chartRows.length) {
          metricTotals[f.name] = rounded(r.chartRows.reduce((sum, row) => sum + Number(row[f.name] || 0), 0))
        } else if (r.count <= rows.length && rows.length) {
          metricTotals[f.name] = rounded(rows.reduce((sum, row) => sum + Number(row[f.name] || 0), 0))
        } else if (f.mean != null) {
          metricTotals[f.name] = rounded(f.mean * (r.count - f.nulls))
        }
      }
    }
    nodes[s.id] = {
      id: s.id,
      label: selfLabel(s),
      count: r.count,
      alertCount: r.alerts.length,
      alertTexts: r.alerts.map(a => a.text),
      columns: r.fields.map(f => ({
        name: f.name,
        type: f.type,
        nulls: f.nulls,
        distinct: f.distinct,
        mean: f.mean,
      })),
      metricTotals,
    }
  }
  return { label, capturedAt: new Date().toISOString(), nodes }
}

export function compareSnapshot(before: PipelineSnapshot, steps: Step[], results: Results): NodeDiff[] {
  const after = captureSnapshot(steps, results, 'Current')
  const ids = Array.from(new Set([...Object.keys(before.nodes), ...Object.keys(after.nodes)]))
  const diffs: NodeDiff[] = []

  for (const id of ids) {
    const b = before.nodes[id]
    const a = after.nodes[id]
    if (!b && !a) continue
    const beforeCount = b?.count ?? 0
    const afterCount = a?.count ?? 0
    const rowDelta = afterCount - beforeCount
    const rowDeltaPct = beforeCount ? rounded((rowDelta * 100) / beforeCount) : afterCount ? 100 : 0

    const bColMap = new Map((b?.columns || []).map(c => [c.name, c]))
    const aColMap = new Map((a?.columns || []).map(c => [c.name, c]))
    const addedColumns = [...aColMap.keys()].filter(n => !bColMap.has(n))
    const removedColumns = [...bColMap.keys()].filter(n => !aColMap.has(n))
    const retypedColumns = [...aColMap.values()]
      .filter(c => bColMap.has(c.name) && bColMap.get(c.name)!.type !== c.type)
      .map(c => ({ name: c.name, before: bColMap.get(c.name)!.type, after: c.type }))

    const bAlerts = new Set(b?.alertTexts || [])
    const aAlerts = new Set(a?.alertTexts || [])
    const resolvedAlerts = [...bAlerts].filter(t => !aAlerts.has(t))
    const newAlerts = [...aAlerts].filter(t => !bAlerts.has(t))

    const metricKeys = Array.from(
      new Set([...Object.keys(b?.metricTotals || {}), ...Object.keys(a?.metricTotals || {})]),
    )
    const metricShifts = metricKeys
      .map(name => {
        const bv = b?.metricTotals[name] ?? 0
        const av = a?.metricTotals[name] ?? 0
        const delta = rounded(av - bv)
        const deltaPct = bv ? rounded((delta * 100) / bv) : av ? 100 : 0
        return { name, before: bv, after: av, delta, deltaPct }
      })
      .filter(m => Math.abs(m.delta) > 0.001)

    const changed =
      rowDelta !== 0 ||
      addedColumns.length > 0 ||
      removedColumns.length > 0 ||
      retypedColumns.length > 0 ||
      resolvedAlerts.length > 0 ||
      newAlerts.length > 0 ||
      metricShifts.length > 0

    diffs.push({
      id,
      label: a?.label || b?.label || id,
      beforeCount,
      afterCount,
      rowDelta,
      rowDeltaPct,
      addedColumns,
      removedColumns,
      retypedColumns,
      resolvedAlerts,
      newAlerts,
      metricShifts,
      changed,
    })
  }
  return diffs
}
