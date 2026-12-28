/** Optional, separate, dependency-free interactive preview engine supporting all 11 FlowSQL v2.0 node kinds. Never used as a silent DuckDB fallback. */
import type { Column, Config, Execution, FilterRule, JoinStats, PageQuery, Profile, Results, Row, Scalar, Step } from './core.ts'
import {
  bodySQL,
  classifyCardinality,
  computeNumericStats,
  computeTopValues,
  diagnose,
  errorResult,
  histogram,
  isNumber,
  normalizeAggGroups,
  normalizeAggMetrics,
  normalizeFilterRules,
  normalizeJoinKeys,
  resolveChart,
  rounded,
  safeCustomSQL,
  schemas,
  topological,
  uniqueRight,
} from './core.ts'
import { enrichPipelineDiagnostics } from './lineage.ts'

function localConvert(value: string): Scalar {
  if (value === '') return null
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(value) && Number.isFinite(+value) && Math.abs(+value) < Number.MAX_SAFE_INTEGER) {
    return +value
  }
  if (value === 'true') return true
  if (value === 'false') return false
  return value
}

export function csv(text: string): Row[] {
  const records: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  const push = () => {
    row.push(value)
    value = ''
  }
  const end = () => {
    push()
    if (row.length > 1 || row[0]) records.push(row)
    row = []
  }
  text = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && ch === ',') push()
    else if (!quoted && (ch === '\n' || ch === '\r')) {
      end()
      if (ch === '\r' && text[i + 1] === '\n') i++
    } else value += ch
  }
  if (quoted) throw Error('Unclosed CSV quote')
  if (value || row.length) end()
  const names = records.shift() || []
  if (!names.length || new Set(names).size !== names.length || names.some(n => !n)) {
    throw Error('Expected a header with unique column names')
  }
  if (records.length > 50000) throw Error('Use the DuckDB build for CSV files over 50,000 rows.')
  return records.map((record, i) => {
    if (record.length !== names.length) throw Error('CSV field count differs on row ' + (i + 2))
    return Object.fromEntries(names.map((n, j) => [n, localConvert(record[j])]))
  })
}

export function parseJSONRecords(text: string): Row[] {
  const trimmed = text.replace(/^\uFEFF/, '').trim()
  if (!trimmed) throw Error('JSON file is empty.')
  let parsed: unknown[]
  if (trimmed.startsWith('[')) {
    const raw = JSON.parse(trimmed)
    if (!Array.isArray(raw)) throw Error('Expected a JSON array of objects or NDJSON lines.')
    parsed = raw
  } else {
    // NDJSON (newline-delimited JSON)
    parsed = trimmed
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean)
      .map(l => JSON.parse(l))
  }
  if (!parsed.length) throw Error('JSON contains no rows.')
  if (parsed.length > 50000) throw Error('Use the DuckDB build for JSON files over 50,000 rows.')
  const keySet = new Set<string>()
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw Error('JSON records must be objects.')
    }
    for (const k of Object.keys(item as Record<string, unknown>)) keySet.add(k)
  }
  const cols = Array.from(keySet)
  return parsed.map(item => {
    const rec = item as Record<string, unknown>
    return Object.fromEntries(
      cols.map(k => {
        const v = rec[k]
        if (v == null) return [k, null]
        if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return [k, v]
        return [k, JSON.stringify(v)]
      }),
    )
  })
}

function localDescribe(rows: Row[], fallback: Column[] = []): Column[] {
  if (!rows.length) return fallback
  return Object.keys(rows[0]).map(name => {
    const values = rows.map(r => r[name]).filter(v => v != null)
    const type =
      values.length && values.every(v => typeof v === 'boolean')
        ? 'BOOLEAN'
        : values.length && values.every(v => typeof v === 'number')
          ? values.every(Number.isInteger)
            ? 'BIGINT'
            : 'DOUBLE'
          : values.length && values.every(v => /^\d{4}-\d{2}-\d{2}/.test(String(v)))
            ? 'DATE'
            : 'VARCHAR'
    return { name, type }
  })
}

function localCompare(a: Scalar, b: Scalar): number {
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b))
}

function localRuleMatch(r: Row, rule: FilterRule): boolean {
  const x = r[rule.column]
  if (rule.op === 'IS NULL') return x == null
  if (rule.op === 'IS NOT NULL') return x != null
  if (x == null) return false
  const raw = rule.value ?? ''
  if (rule.op === 'contains') return String(x).includes(raw)
  if (rule.op === 'starts_with') return String(x).startsWith(raw)
  if (rule.op === 'ends_with') return String(x).endsWith(raw)
  if (rule.op === 'IN' || rule.op === 'NOT IN') {
    const items = raw
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    const matched = items.some(item => {
      const target = typeof x === 'number' ? Number(item) : item
      return localCompare(x, target) === 0
    })
    return rule.op === 'IN' ? matched : !matched
  }
  const v = typeof x === 'number' ? Number(raw) : raw
  if (typeof v === 'number' && !Number.isFinite(v)) throw Error('Expected a number')
  const d = localCompare(x, v)
  switch (rule.op) {
    case '=':
      return d === 0
    case '!=':
      return d !== 0
    case '>':
      return d > 0
    case '>=':
      return d >= 0
    case '<':
      return d < 0
    case '<=':
      return d <= 0
    default:
      return String(x).includes(String(v))
  }
}

function localFilterMatch(r: Row, c: Config): boolean {
  const rules = normalizeFilterRules(c)
  if (!rules.length) return true
  return c.logic === 'OR' ? rules.some(rule => localRuleMatch(r, rule)) : rules.every(rule => localRuleMatch(r, rule))
}

// Scalar arithmetic evaluator, purposefully not JavaScript eval.
function localArithmetic(text: string, r: Row): Scalar {
  const input = text.match(/\d+(?:\.\d+)?|[A-Za-z_][A-Za-z_0-9]*|"[^"]+"|[-+*/()]|[^\s]/g) || []
  let i = 0
  function atom(): number {
    const token = input[i++] || ''
    if (token === '(') {
      const n = sum()
      if (input[i++] !== ')') throw Error('Expected )')
      return n
    }
    if (token === '-') return -atom()
    if (/^\d/.test(token)) return Number(token)
    const name = token.replace(/^"|"$/g, '')
    if (!Object.hasOwn(r, name)) throw Error('Preview supports arithmetic only. Use DuckDB for full SQL.')
    return r[name] == null ? NaN : Number(r[name])
  }
  function product() {
    let n = atom()
    while (input[i] === '*' || input[i] === '/') n = input[i++] === '*' ? n * atom() : n / atom()
    return n
  }
  function sum() {
    let n = product()
    while (input[i] === '+' || input[i] === '-') n = input[i++] === '+' ? n + product() : n - product()
    return n
  }
  const out = sum()
  if (i !== input.length) throw Error('Use the DuckDB build for SQL functions.')
  return Number.isFinite(out) ? out : null
}

function compositeKey(row: Row, cols: string[]): string | null {
  const parts: string[] = []
  for (const col of cols) {
    const v = row[col]
    if (v == null) return null
    parts.push(typeof v + ':' + String(v))
  }
  return parts.join('\u001f')
}

function displayCompositeKey(row: Row, cols: string[]): string {
  return cols.map(col => String(row[col] ?? 'NULL')).join(' | ')
}

function localJoin(s: Step, left: Row[], right: Row[], results: Results) {
  const mode = s.cfg.mode || 'LEFT'
  const pairs = normalizeJoinKeys(s.cfg)
  const leftKeys = pairs.map(p => p.left)
  const rightKeys = pairs.map(p => p.right)
  const fields = results[s.inputs[0]].fields
  const rfields = results[s.inputs[1]].fields
  const renamed = uniqueRight(fields, rfields)

  // Compute empirical cardinality & NULL key counts before dedup
  const leftCounts = new Map<string, number>()
  const rightCounts = new Map<string, number>()
  let leftNullKeys = 0
  let rightNullKeys = 0
  for (const l of left) {
    const k = compositeKey(l, leftKeys)
    if (k == null) leftNullKeys++
    else leftCounts.set(k, (leftCounts.get(k) || 0) + 1)
  }
  for (const r of right) {
    const k = compositeKey(r, rightKeys)
    if (k == null) rightNullKeys++
    else rightCounts.set(k, (rightCounts.get(k) || 0) + 1)
  }

  const byKey = new Map<string, Row[]>()
  const keyDisplay = new Map<string, string>()
  for (const r of right) {
    const k = compositeKey(r, rightKeys)
    if (k == null) continue
    const arr = byKey.get(k) || []
    arr.push(r)
    byKey.set(k, arr)
    if (!keyDisplay.has(k)) keyDisplay.set(k, displayCompositeKey(r, rightKeys))
  }

  if (s.cfg.dedup && mode !== 'SEMI' && mode !== 'ANTI') {
    for (const [k, rows] of byKey) {
      rows.sort((a, b) => {
        if (s.cfg.dedupOrder) {
          const d = localCompare(a[s.cfg.dedupOrder], b[s.cfg.dedupOrder])
          if (d) return s.cfg.dedupDir === 'DESC' ? -d : d
        }
        for (const f of rfields) {
          const d = localCompare(a[f.name], b[f.name])
          if (d) return d
        }
        return 0
      })
      byKey.set(k, rows.slice(0, 1))
    }
  }

  const seen = new Set<Row>()
  const frequencies = new Map<string, number>()
  const out: Row[] = []
  const append = (l?: Row, r?: Row) => {
    if (out.length >= 250000) throw Error('Preview join exceeds 250,000 rows. Use the DuckDB build.')
    if (mode === 'SEMI' || mode === 'ANTI') {
      if (l) out.push({ ...l })
      return
    }
    out.push(
      Object.fromEntries([
        ...fields.map(f => [f.name, l?.[f.name] ?? null]),
        ...rfields.map((f, i) => [renamed[i].name, r?.[f.name] ?? null]),
      ]),
    )
  }

  let missed = 0
  for (const l of left) {
    const key = compositeKey(l, leftKeys)
    const matches = key == null ? [] : byKey.get(key) || []
    if (!matches.length) {
      missed++
      if (mode === 'LEFT' || mode === 'FULL' || mode === 'ANTI') append(l)
    } else {
      if (mode === 'SEMI') {
        seen.add(matches[0])
        append(l)
      } else if (mode === 'ANTI') {
        seen.add(matches[0])
      } else {
        if (matches.length > 1) frequencies.set(key!, (frequencies.get(key!) || 0) + matches.length - 1)
        for (const r of matches) {
          seen.add(r)
          append(l, r)
        }
      }
    }
  }

  let rightUnmatched = 0
  for (const r of right) {
    if (!seen.has(r)) rightUnmatched++
  }
  if (mode === 'RIGHT' || mode === 'FULL') {
    for (const r of right) if (!seen.has(r)) append(undefined, r)
  }

  const effRightCounts = s.cfg.dedup ? new Map(Array.from(byKey, ([k]) => [k, 1])) : rightCounts
  const rightNonNull = s.cfg.dedup ? byKey.size : right.length - rightNullKeys
  const rightDistinct = effRightCounts.size
  const leftNonNull = left.length - leftNullKeys
  const leftDistinct = leftCounts.size

  const joinStats: JoinStats = {
    cardinality: classifyCardinality(leftNonNull, leftDistinct, rightNonNull, rightDistinct),
    leftRows: left.length,
    rightRows: right.length,
    leftDistinct,
    rightDistinct,
    leftNullKeys,
    rightNullKeys,
    leftUnmatched: missed,
    rightUnmatched,
    maxLeftMult: Math.max(0, ...leftCounts.values()),
    maxRightMult: Math.max(0, ...effRightCounts.values()),
    fanoutRatio: left.length ? rounded(out.length / left.length) : 1,
  }

  const keys = Array.from(frequencies, ([k, extra]) => ({
    key: keyDisplay.get(k) || k,
    matches: byKey.get(k)!.length,
    extra,
  }))
    .sort((a, b) => b.extra - a.extra || a.key.localeCompare(b.key))
    .slice(0, 5)

  const alerts = diagnose({
    kind: 'join',
    left: left.length,
    output: out.length,
    keys,
    missing: ['INNER', 'RIGHT', 'SEMI'].includes(mode) ? missed : mode === 'ANTI' ? left.length - out.length : 0,
    unmatched: mode === 'LEFT' ? missed : 0,
    nullFields: mode === 'SEMI' || mode === 'ANTI' ? [] : renamed.map(f => f.name),
    joinStats,
  })
  return { out, alerts, joinStats, fields: mode === 'SEMI' || mode === 'ANTI' ? [...fields] : [...fields, ...renamed] }
}

function localDedup(rows: Row[], cols: Column[], c: Config): Row[] {
  const keys = (c.keys || []).filter(Boolean)
  if (!keys.length) {
    const seen = new Set<string>()
    return rows.filter(r => {
      const k = JSON.stringify(cols.map(f => r[f.name]))
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }
  const groups = new Map<string, Row[]>()
  for (const r of rows) {
    const k = JSON.stringify(keys.map(col => r[col]))
    const arr = groups.get(k) || []
    arr.push(r)
    groups.set(k, arr)
  }
  const out: Row[] = []
  for (const grp of groups.values()) {
    grp.sort((a, b) => {
      if (c.orderBy) {
        const d = localCompare(a[c.orderBy], b[c.orderBy])
        if (d) return c.orderDir === 'DESC' ? -d : d
      }
      for (const f of cols) {
        const d = localCompare(a[f.name], b[f.name])
        if (d) return d
      }
      return 0
    })
    out.push(grp[0])
  }
  return out
}

function localGrouped(left: Row[], c: Config): Row[] {
  const groupCols = normalizeAggGroups(c)
  const metrics = normalizeAggMetrics(c)
  const groups = new Map<string, { keyRow: Row; rows: Row[] }>()
  if (!groupCols.length) groups.set('__all__', { keyRow: {}, rows: [] })

  for (const r of left) {
    const key = groupCols.length ? JSON.stringify(groupCols.map(g => r[g])) : '__all__'
    let entry = groups.get(key)
    if (!entry) {
      entry = { keyRow: Object.fromEntries(groupCols.map(g => [g, r[g] ?? null])), rows: [] }
      groups.set(key, entry)
    }
    entry.rows.push(r)
  }

  return Array.from(groups.values()).map(({ keyRow, rows }) => {
    const out: Row = { ...keyRow }
    for (const m of metrics) {
      const alias = m.alias || m.fn.toLowerCase() + '_' + (m.column || 'rows')
      const vals = rows.map(r => (m.column ? r[m.column] : 1)).filter(v => v != null)
      let res: Scalar = null
      if (m.fn === 'COUNT') res = m.column ? vals.length : rows.length
      else if (m.fn === 'COUNT_DISTINCT') res = new Set(vals.map(v => String(v))).size
      else if (m.fn === 'STRING_AGG') res = Array.from(new Set(vals.map(String))).sort().join(', ')
      else if (vals.length) {
        if (m.fn === 'MIN' || m.fn === 'MAX') {
          res = vals.reduce((a, b) => (localCompare(a, b) > 0) === (m.fn === 'MIN') ? b : a)
        } else {
          const ns = vals.map(Number)
          if (ns.some(n => !Number.isFinite(n))) throw Error('Choose a numeric metric for ' + m.fn + '.')
          if (m.fn === 'SUM') res = rounded(ns.reduce((a, b) => a + b, 0))
          else if (m.fn === 'AVG') res = rounded(ns.reduce((a, b) => a + b, 0) / ns.length)
          else if (m.fn === 'MEDIAN') {
            ns.sort((a, b) => a - b)
            const mid = Math.floor(ns.length / 2)
            res = rounded(ns.length % 2 ? ns[mid] : (ns[mid - 1] + ns[mid]) / 2)
          } else if (m.fn === 'STDDEV') {
            if (ns.length < 2) res = 0
            else {
              const mean = ns.reduce((a, b) => a + b, 0) / ns.length
              res = rounded(Math.sqrt(ns.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (ns.length - 1)))
            }
          }
        }
      }
      out[alias] = res
    }
    return out
  })
}

function localCast(val: Scalar, cast?: string): Scalar {
  if (val == null || !cast) return val
  switch (cast) {
    case 'VARCHAR':
      return String(val)
    case 'BIGINT':
      return Number.isFinite(Number(val)) ? Math.trunc(Number(val)) : null
    case 'DOUBLE':
      return Number.isFinite(Number(val)) ? Number(val) : null
    case 'BOOLEAN':
      return Boolean(val) && String(val).toLowerCase() !== 'false' && val !== 0
    case 'DATE':
    case 'TIMESTAMP':
      return String(val)
    default:
      return val
  }
}

function localSelect(rows: Row[], cols: Column[], c: Config): { rows: Row[]; fallback: Column[] } {
  if (c.columns && c.columns.length) {
    const active = c.columns.filter(col => col.included !== false && col.source)
    const fallback: Column[] = active.map(col => {
      const orig = cols.find(f => f.name === col.source)
      return { name: col.alias?.trim() || col.source, type: col.cast || orig?.type || 'VARCHAR' }
    })
    const out = rows.map(r =>
      Object.fromEntries(active.map(col => [col.alias?.trim() || col.source, localCast(r[col.source] ?? null, col.cast)])),
    )
    return { rows: out, fallback }
  }
  if (c.drop && c.drop.length) {
    const dropSet = new Set(c.drop)
    const kept = cols.filter(f => !dropSet.has(f.name))
    const out = rows.map(r => Object.fromEntries(kept.map(f => [f.name, r[f.name] ?? null])))
    return { rows: out, fallback: kept }
  }
  return { rows: rows.map(r => ({ ...r })), fallback: cols }
}

function localUnion(left: Row[], right: Row[], lCols: Column[], rCols: Column[], mode: 'ALL' | 'DISTINCT'): { rows: Row[]; fallback: Column[] } {
  const nameMap = new Map<string, Column>()
  for (const c of [...lCols, ...rCols]) if (!nameMap.has(c.name)) nameMap.set(c.name, c)
  const fallback = Array.from(nameMap.values())
  const normalize = (r: Row): Row => Object.fromEntries(fallback.map(f => [f.name, r[f.name] ?? null]))
  let combined = [...left.map(normalize), ...right.map(normalize)]
  if (mode === 'DISTINCT') {
    const seen = new Set<string>()
    combined = combined.filter(r => {
      const key = JSON.stringify(fallback.map(f => r[f.name]))
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  return { rows: combined, fallback }
}

function localCustomSQL(query: string, left: Row[], cols: Column[]): Row[] {
  const clean = safeCustomSQL(query)
  // Lightweight subset for portable preview: SELECT * FROM input [LIMIT N]
  const simple = clean.match(/^select\s+\*\s+from\s+"?input"?(?:\s+limit\s+(\d+))?$/i)
  if (simple) {
    const lim = simple[1] ? Number(simple[1]) : left.length
    return left.slice(0, lim).map(r => ({ ...r }))
  }
  void cols
  throw Error('Complex Custom SQL requires the DuckDB-WASM edition. Portable preview supports SELECT * FROM input [LIMIT N].')
}

export const executeLocal: Execution = async (steps, tables) => {
  const full: Record<string, Row[]> = {}
  const results: Results = {}

  for (const s of topological(steps, false)) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    try {
      const c = s.cfg
      const [l, r] = s.inputs
      const left = full[l] || []
      const columns = results[l]?.fields || []
      if (s.inputs.filter(Boolean).some(id => results[id]?.error)) throw Error('Resolve the upstream node first.')
      bodySQL(s, tables, schemas(results))

      let rows: Row[] = []
      let fallback: Column[] = columns
      let alerts: ReturnType<typeof diagnose> = []
      let joinStats: JoinStats | undefined
      const check = (name?: string, cols: Column[] = columns) => {
        if (name && !cols.some(f => f.name === name)) throw Error('Unknown column: ' + name)
      }

      switch (s.kind) {
        case 'source': {
          const t = tables[c.dataset!]
          if (!t) throw Error('Choose a dataset.')
          if (t.format === 'parquet') throw Error('Open the DuckDB edition for Parquet.')
          if (t.rows) rows = t.rows
          else if (t.format === 'json') rows = parseJSONRecords(new TextDecoder().decode(t.bytes))
          else rows = csv(new TextDecoder().decode(t.bytes))
          if (!rows.length) throw Error('No data rows')
          break
        }
        case 'join': {
          for (const pair of normalizeJoinKeys(c)) {
            check(pair.left)
            check(pair.right, results[r].fields)
          }
          const joined = localJoin(s, left, full[r], results)
          rows = joined.out
          alerts = joined.alerts
          joinStats = joined.joinStats
          fallback = joined.fields
          break
        }
        case 'dedup': {
          for (const k of c.keys || []) check(k)
          if (c.orderBy) check(c.orderBy)
          rows = localDedup(left, columns, c)
          alerts = diagnose({ left: left.length, output: rows.length, kind: 'dedup' })
          break
        }
        case 'filter': {
          for (const rule of normalizeFilterRules(c)) check(rule.column)
          rows = left.filter(row => localFilterMatch(row, c))
          alerts = diagnose({ left: left.length, output: rows.length, kind: 'filter' })
          break
        }
        case 'aggregate': {
          for (const g of normalizeAggGroups(c)) check(g)
          for (const m of normalizeAggMetrics(c)) if (m.column) check(m.column)
          rows = localGrouped(left, c)
          fallback = [
            ...normalizeAggGroups(c).map(g => columns.find(f => f.name === g) || { name: g, type: 'VARCHAR' }),
            ...normalizeAggMetrics(c).map(m => ({
              name: m.alias || m.fn.toLowerCase() + '_' + (m.column || 'rows'),
              type: m.fn === 'STRING_AGG' ? 'VARCHAR' : 'DOUBLE',
            })),
          ]
          break
        }
        case 'select': {
          const res = localSelect(left, columns, c)
          rows = res.rows
          fallback = res.fallback
          break
        }
        case 'derive': {
          rows = left.map(row => ({ ...row, [c.alias!]: localArithmetic(c.expr!, row) }))
          fallback = [...columns, { name: c.alias!, type: 'DOUBLE' }]
          break
        }
        case 'sort': {
          const rules = (c.sortBy || []).filter(rule => rule.column)
          for (const rule of rules) check(rule.column)
          rows = [...left].sort((a, b) => {
            for (const rule of rules) {
              if (a[rule.column] == null && b[rule.column] == null) continue
              if (a[rule.column] == null) return 1
              if (b[rule.column] == null) return -1
              const d = localCompare(a[rule.column], b[rule.column])
              if (d) return rule.dir === 'DESC' ? -d : d
            }
            return 0
          })
          const off = c.offset && c.offset > 0 ? Math.floor(c.offset) : 0
          const lim = c.limit && c.limit > 0 ? Math.floor(c.limit) : rows.length
          rows = rows.slice(off, off + lim)
          break
        }
        case 'union': {
          const u = localUnion(left, full[r] || [], columns, results[r]?.fields || [], c.unionMode || 'ALL')
          rows = u.rows
          fallback = u.fallback
          break
        }
        case 'sql': {
          rows = localCustomSQL(c.query || '', left, columns)
          break
        }
        case 'chart': {
          const p = resolveChart(c, columns)
          rows = [...left]
            .sort((a, b) =>
              !p.y
                ? 0
                : a[p.y] == null
                  ? 1
                  : b[p.y] == null
                    ? -1
                    : localCompare(a[p.y], b[p.y]) * (p.order === 'ASC' ? 1 : -1) || localCompare(a[p.x], b[p.x]),
            )
            .slice(0, p.limit)
          break
        }
      }

      full[s.id] = rows
      const fields: Profile[] = localDescribe(rows, fallback).map(f => {
        const valid = rows.map(r => r[f.name]).filter(v => v != null)
        const stats = computeNumericStats(rows.slice(0, 2000), f)
        const topValues = !isNumber(f.type) ? computeTopValues(rows.slice(0, 2000), f.name, 5) : undefined
        return {
          ...f,
          distinct: new Set(valid).size,
          nulls: rows.length - valid.length,
          bins: histogram(rows.slice(0, 512), f),
          ...stats,
          topValues,
        }
      })
      const durationMs = rounded((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
      results[s.id] = {
        count: rows.length,
        rows: rows.slice(0, 20),
        fields,
        alerts,
        joinStats,
        durationMs,
        cached: false,
        chartRows: s.kind === 'chart' ? rows : undefined,
      }
    } catch (e) {
      const durationMs = rounded((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
      results[s.id] = errorResult(e instanceof Error ? e.message : String(e), durationMs)
    }
  }

  enrichPipelineDiagnostics(steps, results)

  const queryPage = async (id: string, q: PageQuery) => {
    let list = full[id] || []
    const needle = (q.search || '').trim().toLowerCase()
    if (needle) {
      list = list.filter(row => Object.values(row).some(v => v != null && String(v).toLowerCase().includes(needle)))
    }
    if (q.sortCol) {
      const col = q.sortCol
      const dir = q.sortDir === 'DESC' ? -1 : 1
      list = [...list].sort((a, b) => {
        if (a[col] == null && b[col] == null) return 0
        if (a[col] == null) return 1
        if (b[col] == null) return -1
        return localCompare(a[col], b[col]) * dir
      })
    }
    return { rows: list.slice(q.offset, q.offset + q.size), total: list.length }
  }

  return {
    results,
    page: async (id, start, size) => full[id]?.slice(start, start + size) || [],
    queryPage,
    exportRows: async (id, limit = 50000) => (full[id] || []).slice(0, limit),
    explain: async id => {
      const step = steps.find(x => x.id === id)
      return step
        ? 'Portable JS Engine (in-memory)\nStep: ' + step.kind.toUpperCase() + ' "' + step.label + '"\nRows: ' + (full[id]?.length ?? 0) + '\n\nSwitch to the DuckDB-WASM edition for physical query plans (EXPLAIN).'
        : ''
    },
    close: async () => {},
  }
}
