/** DuckDB-WASM 1.32.0 (eh + mvp) incremental execution engine with Merkle content-hash caching, SUMMARIZE profiling, and full join cardinality diagnostics. */
import * as duckdb from '@duckdb/duckdb-wasm'
import mvpWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url'
import type {
  Column,
  Execution,
  JoinStats,
  PageQuery,
  Profile,
  Result,
  Results,
  Row,
  Scalar,
  SourceData,
  Step,
  Tables,
} from './core.ts'
import {
  bodySQL,
  canonicalStepHash,
  classifyCardinality,
  computeNumericStats,
  computeTopValues,
  diagnose,
  errorResult,
  hashString,
  histogram,
  isNumber,
  literal,
  normalizeJoinKeys,
  quote,
  rounded,
  schemas,
  sourceSQL,
  topological,
  uniqueRight,
} from './core.ts'
import { enrichPipelineDiagnostics } from './lineage.ts'
import { parseJSONRecords } from './local.ts'
import { rowsToSafeCSV } from './exports.ts'

type Query = (sql: string) => Promise<Row[]>

type CachedNode = {
  hash: string
  relName: string
  baseResult: Result
}

type CachedSource = {
  fingerprint: string
  tableName: string
  vfsName?: string
}

type EngineState = {
  db: duckdb.AsyncDuckDB
  con: duckdb.AsyncDuckDBConnection
  worker: Worker
  sources: Map<string, CachedSource>
  nodes: Map<string, CachedNode>
  bundleName: 'eh' | 'mvp'
}

let enginePromise: Promise<EngineState> | undefined
let runLock: Promise<unknown> = Promise.resolve()

async function initEngine(): Promise<EngineState> {
  const bundles: duckdb.DuckDBBundles = {
    mvp: { mainModule: mvpWasm, mainWorker: mvpWorker },
    eh: { mainModule: ehWasm, mainWorker: ehWorker },
  }
  const bundle = await duckdb.selectBundle(bundles)
  const bundleName: 'eh' | 'mvp' = bundle.mainModule === ehWasm ? 'eh' : 'mvp'
  const worker = new Worker(bundle.mainWorker!)
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
  try {
    await db.instantiate(bundle.mainModule)
    await db.open({
      allowUnsignedExtensions: false,
      query: { castBigIntToDouble: true, castDecimalToDouble: true },
    })
    const con = await db.connect()
    // Point DuckDB extension loader to our own static origin so Parquet works 100% locally with zero CDN requests
    const localExtBase =
      typeof window !== 'undefined' && window.location?.origin
        ? new URL('./extensions', window.location.href).href.replace(/\/$/, '')
        : ''
    const setupStmts = [
      ...(localExtBase ? ['SET custom_extension_repository = ' + literal(localExtBase)] : []),
      'SET allow_community_extensions = false',
      'SET autoinstall_known_extensions = false',
      "SET memory_limit = '1GB'",
    ]
    for (const stmt of setupStmts) {
      try {
        await con.query(stmt)
      } catch {
        // Ignore version-specific settings if unsupported
      }
    }
    return { db, con, worker, sources: new Map(), nodes: new Map(), bundleName }
  } catch (e) {
    worker.terminate()
    enginePromise = undefined
    throw e
  }
}

async function resetEngine(): Promise<void> {
  const current = enginePromise
  enginePromise = undefined
  if (!current) return
  try {
    const state = await current
    await state.con.close().catch(() => {})
    await state.db.terminate().catch(() => {})
    state.worker.terminate()
  } catch {
    // Ignore cleanup errors on crashed worker
  }
}

function cell(value: unknown): Scalar {
  if (value == null) return null
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') return value
  return String(value)
}

const num = (value: Scalar | undefined) => {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}

function displayCols(fields: Column[]) {
  return fields
    .map(f => {
      const n = quote(f.name)
      return isNumber(f.type) || f.type === 'BOOLEAN' ? n : 'CAST(' + n + ' AS VARCHAR) AS ' + n
    })
    .join(', ')
}

function sourceFingerprint(key: string, data: SourceData): string {
  if (data.fingerprint) return data.fingerprint
  if (data.bytes) {
    const len = data.bytes.byteLength
    const head = Array.from(data.bytes.subarray(0, Math.min(64, len))).join(',')
    const tail = Array.from(data.bytes.subarray(Math.max(0, len - 64), len)).join(',')
    return hashString(key + '|' + data.name + '|' + (data.format || 'csv') + '|' + len + '|' + head + '|' + tail)
  }
  const len = data.rows?.length || 0
  const first = data.rows?.[0] ? JSON.stringify(data.rows[0]) : ''
  const last = len > 1 ? JSON.stringify(data.rows![len - 1]) : ''
  return hashString(key + '|' + data.name + '|rows|' + len + '|' + first + '|' + last)
}

async function runSummarize(query: Query, table: string, fields: Column[]): Promise<Map<string, Row>> {
  const map = new Map<string, Row>()
  if (!fields.length) return map
  // Batch wide tables (>48 columns) to stay well within Wasm32 stack and memory ceilings
  const chunkSize = 48
  for (let i = 0; i < fields.length; i += chunkSize) {
    const slice = fields.slice(i, i + chunkSize)
    const selectList = slice.map(f => quote(f.name)).join(', ')
    try {
      const rows = await query(
        'SELECT column_name, min, max, CAST(avg AS VARCHAR) AS avg, CAST(std AS VARCHAR) AS std, ' +
          'CAST(q25 AS VARCHAR) AS q25, CAST(q50 AS VARCHAR) AS q50, CAST(q75 AS VARCHAR) AS q75 ' +
          'FROM (SUMMARIZE SELECT ' +
          selectList +
          ' FROM ' +
          table +
          ')',
      )
      for (const r of rows) map.set(String(r.column_name), r)
    } catch {
      // Fallback gracefully for exotic nested types (MAP/UNION)
    }
  }
  return map
}

async function profileTable(query: Query, table: string, fields: Column[]) {
  if (!fields.length) return { fields: [] as Profile[], count: 0, rows: [] as Row[] }
  // Exact row count, exact NULL count, and exact DISTINCT count in one aggregate pass
  const stats = [
    'count(*) AS n',
    ...fields.flatMap((f, i) => [
      'count(*) - count(' + quote(f.name) + ') AS n' + i,
      'count(DISTINCT ' + quote(f.name) + ') AS d' + i,
    ]),
  ]
  const [totals] = await query('SELECT ' + stats.join(', ') + ' FROM ' + table)
  const count = num(totals?.n)
  const rows = await query('SELECT ' + displayCols(fields) + ' FROM ' + table + ' LIMIT 512')
  const summaryMap = count > 0 ? await runSummarize(query, table, fields) : new Map<string, Row>()

  const columns: Profile[] = fields.map((f, i) => {
    const sumRow = summaryMap.get(f.name)
    const fallbackStats = !sumRow && count > 0 ? computeNumericStats(rows, f) : {}
    const parseOptNum = (v: Scalar | undefined) => {
      if (v == null || v === '') return null
      const parsed = Number(v)
      return Number.isFinite(parsed) ? rounded(parsed) : null
    }
    const topValues = !isNumber(f.type) && count > 0 ? computeTopValues(rows, f.name, 5) : undefined
    return {
      ...f,
      nulls: num(totals?.['n' + i]),
      distinct: num(totals?.['d' + i]),
      bins: histogram(rows, f),
      min: sumRow ? (sumRow.min == null ? null : String(sumRow.min)) : (fallbackStats.min ?? null),
      max: sumRow ? (sumRow.max == null ? null : String(sumRow.max)) : (fallbackStats.max ?? null),
      mean: sumRow ? parseOptNum(sumRow.avg) : (fallbackStats.mean ?? null),
      std: sumRow ? parseOptNum(sumRow.std) : (fallbackStats.std ?? null),
      q25: sumRow ? (sumRow.q25 == null ? null : String(sumRow.q25)) : (fallbackStats.q25 ?? null),
      median: sumRow ? (sumRow.q50 == null ? null : String(sumRow.q50)) : (fallbackStats.median ?? null),
      q75: sumRow ? (sumRow.q75 == null ? null : String(sumRow.q75)) : (fallbackStats.q75 ?? null),
      topValues,
    }
  })

  return { fields: columns, count, rows: rows.slice(0, 20) }
}

async function joinDiagnostics(
  s: Step,
  res: Results,
  q: Query,
  relMap: Record<string, string>,
): Promise<{ alerts: ReturnType<typeof diagnose>; joinStats?: JoinStats }> {
  const [l, r] = s.inputs
  const left = res[l]?.count || 0
  const output = res[s.id].count
  if (s.kind !== 'join') return { alerts: diagnose({ left, output, kind: s.kind }) }

  const a = relMap[l]
  const b = relMap[r]
  const pairs = normalizeJoinKeys(s.cfg)
  const mode = s.cfg.mode || 'LEFT'
  const onClause = pairs.map(p => 'l.' + quote(p.left) + ' = r.' + quote(p.right)).join(' AND ')
  const leftKeyCols = pairs.map(p => quote(p.left))
  const rightKeyCols = pairs.map(p => quote(p.right))
  const leftAnyNull = leftKeyCols.map(c => c + ' IS NULL').join(' OR ')
  const rightAnyNull = rightKeyCols.map(c => c + ' IS NULL').join(' OR ')
  const leftAllNotNull = leftKeyCols.map(c => c + ' IS NOT NULL').join(' AND ')
  const rightAllNotNull = rightKeyCols.map(c => c + ' IS NOT NULL').join(' AND ')

  const [leftMeta] = await q(
    'WITH grp AS (SELECT ' +
      leftKeyCols.join(', ') +
      ', count(*) AS cnt FROM ' +
      a +
      ' WHERE ' +
      leftAllNotNull +
      ' GROUP BY ' +
      leftKeyCols.join(', ') +
      ') SELECT ' +
      '(SELECT count(*) FROM ' +
      a +
      ' WHERE ' +
      leftAnyNull +
      ') AS nulls, count(*) AS dist, COALESCE(max(cnt), 0) AS max_m FROM grp',
  )
  const [rightMeta] = await q(
    'WITH grp AS (SELECT ' +
      rightKeyCols.join(', ') +
      ', count(*) AS cnt FROM ' +
      b +
      ' WHERE ' +
      rightAllNotNull +
      ' GROUP BY ' +
      rightKeyCols.join(', ') +
      ') SELECT ' +
      '(SELECT count(*) FROM ' +
      b +
      ' WHERE ' +
      rightAnyNull +
      ') AS nulls, count(*) AS dist, COALESCE(max(cnt), 0) AS max_m FROM grp',
  )

  const leftUnmatched = num((await q('SELECT count(*) AS n FROM ' + a + ' AS l ANTI JOIN ' + b + ' AS r ON ' + onClause))[0]?.n)
  const rightUnmatched = num(
    (
      await q(
        'SELECT count(*) AS n FROM ' +
          b +
          ' AS r ANTI JOIN ' +
          a +
          ' AS l ON ' +
          onClause,
      )
    )[0]?.n,
  )

  const leftNullKeys = num(leftMeta?.nulls)
  const rightNullKeys = num(rightMeta?.nulls)
  const leftDistinct = num(leftMeta?.dist)
  const rightDistinct = num(rightMeta?.dist)
  const rightRows = res[r]?.count || 0
  const effRightNonNull = s.cfg.dedup ? rightDistinct : rightRows - rightNullKeys
  const effRightMaxMult = s.cfg.dedup ? (rightDistinct > 0 ? 1 : 0) : num(rightMeta?.max_m)

  const joinStats: JoinStats = {
    cardinality: classifyCardinality(left - leftNullKeys, leftDistinct, effRightNonNull, rightDistinct),
    leftRows: left,
    rightRows,
    leftDistinct,
    rightDistinct,
    leftNullKeys,
    rightNullKeys,
    leftUnmatched,
    rightUnmatched,
    maxLeftMult: num(leftMeta?.max_m),
    maxRightMult: effRightMaxMult,
    fanoutRatio: left ? rounded(output / left) : 1,
  }

  let keys: Array<{ key: string; matches: number; extra: number }> = []
  if (output > left && !s.cfg.dedup && mode !== 'SEMI' && mode !== 'ANTI') {
    const lkExpr = pairs.length === 1 ? 'CAST(lhs.k0 AS VARCHAR)' : pairs.map((_, i) => 'CAST(lhs.k' + i + ' AS VARCHAR)').join(" || ' | ' || ")
    const lSelect = pairs.map((p, i) => quote(p.left) + ' AS k' + i).join(', ')
    const rSelect = pairs.map((p, i) => quote(p.right) + ' AS k' + i).join(', ')
    const groupByIdx = pairs.map((_, i) => String(i + 1)).join(', ')
    const matchClause = pairs.map((_, i) => 'lhs.k' + i + ' = rhs.k' + i).join(' AND ')
    const duplicates = await q(
      'WITH lhs AS (SELECT ' +
        lSelect +
        ', count(*) AS n FROM ' +
        a +
        ' WHERE ' +
        leftAllNotNull +
        ' GROUP BY ' +
        groupByIdx +
        '), rhs AS (SELECT ' +
        rSelect +
        ', count(*) AS n FROM ' +
        b +
        ' WHERE ' +
        rightAllNotNull +
        ' GROUP BY ' +
        groupByIdx +
        ' HAVING count(*) > 1) ' +
        'SELECT ' +
        lkExpr +
        ' AS offending, rhs.n AS copies, lhs.n * (rhs.n - 1) AS excess ' +
        'FROM lhs JOIN rhs ON ' +
        matchClause +
        ' ORDER BY excess DESC, offending LIMIT 5',
    )
    keys = duplicates.map(row => ({
      key: String(row.offending),
      matches: num(row.copies),
      extra: num(row.excess),
    }))
  }

  const alerts = diagnose({
    kind: 'join',
    left,
    output,
    missing: ['INNER', 'RIGHT', 'SEMI'].includes(mode) ? leftUnmatched : mode === 'ANTI' ? left - output : 0,
    keys,
    unmatched: mode === 'LEFT' ? leftUnmatched : 0,
    nullFields: mode === 'SEMI' || mode === 'ANTI' ? [] : uniqueRight(res[l].fields, res[r].fields).map(f => f.name),
    joinStats,
  })
  return { alerts, joinStats }
}

function cloneResult(r: Result, overrides?: Partial<Result>): Result {
  return {
    ...r,
    alerts: r.alerts.map(a => ({ ...a, keys: a.keys ? a.keys.map(k => ({ ...k })) : undefined })),
    droppedColumns: r.droppedColumns ? [...r.droppedColumns] : undefined,
    ...overrides,
  }
}

export const executeDuck: Execution = (steps, tables) => {
  const job = runLock.then(() => runDuckPipeline(steps, tables))
  runLock = job.catch(() => {})
  return job
}

async function runDuckPipeline(steps: Step[], tables: Tables) {
  let state: EngineState
  try {
    state = await (enginePromise ??= initEngine())
  } catch (e) {
    await resetEngine()
    throw e
  }

  const q: Query = async sql => {
    const result = await state.con.query(sql)
    return result
      .toArray()
      .map(raw => Object.fromEntries(result.schema.fields.map(f => [f.name, cell(raw[f.name])])))
  }

  const activeSourceKeys = new Set<string>()
  const sourceFingerprints: Record<string, string> = {}

  async function ensureSource(key: string, data: SourceData): Promise<{ tableName: string; fingerprint: string }> {
    const fp = sourceFingerprint(key, data)
    sourceFingerprints[key] = fp
    activeSourceKeys.add(key)
    const cached = state.sources.get(key)
    if (cached && cached.fingerprint === fp) {
      return { tableName: cached.tableName, fingerprint: fp }
    }
    // Replace old source table if mutated
    if (cached) {
      await q('DROP TABLE IF EXISTS ' + cached.tableName).catch(() => {})
      if (cached.vfsName) await state.db.dropFile(cached.vfsName).catch(() => {})
    }
    const tableName = quote('input_' + key + '_' + fp)
    let vfsName: string | undefined
    let sql: string

    if (data.bytes) {
      if (data.format === 'json') {
        // Parse JSON/NDJSON offline and ingest via built-in read_csv_auto so zero external extensions are ever requested!
        const parsedRows = parseJSONRecords(new TextDecoder().decode(data.bytes))
        const colNames = Object.keys(parsedRows[0] || {})
        const colDefs: Column[] = colNames.map(name => ({
          name,
          type: parsedRows.every(r => r[name] == null || typeof r[name] === 'number') ? 'DOUBLE' : 'VARCHAR',
        }))
        const csvBytes = new TextEncoder().encode(rowsToSafeCSV(parsedRows, colDefs, false))
        vfsName = 'flowsql_' + fp + '.csv'
        await state.db.registerFileBuffer(vfsName, csvBytes)
        sql = 'SELECT * FROM read_csv_auto(' + literal(vfsName) + ')'
      } else {
        const ext = data.format === 'parquet' ? 'parquet' : 'csv'
        vfsName = 'flowsql_' + fp + '.' + ext
        await state.db.registerFileBuffer(vfsName, data.bytes.slice())
        sql = 'SELECT * FROM ' + (ext === 'parquet' ? 'read_parquet' : 'read_csv_auto') + '(' + literal(vfsName) + ')'
      }
    } else {
      sql = sourceSQL(data, true, key)
    }

    await q('CREATE OR REPLACE TEMP TABLE ' + tableName + ' AS ' + sql)
    state.sources.set(key, { fingerprint: fp, tableName, vfsName })
    return { tableName, fingerprint: fp }
  }

  const results: Results = {}
  const relMap: Record<string, string> = {}
  const parentHashes: Record<string, string> = {}
  const activeStepIds = new Set<string>()
  const ordered = topological(steps, false)

  try {
    for (const s of ordered) {
      activeStepIds.add(s.id)
      const t0 = performance.now()
      try {
        if (s.inputs.filter(Boolean).some(id => results[id]?.error)) {
          throw Error('Resolve the upstream node first.')
        }

        let srcFp = ''
        let srcRelOverride = ''
        if (s.kind === 'source' && s.cfg.dataset && tables[s.cfg.dataset]) {
          const info = await ensureSource(s.cfg.dataset, tables[s.cfg.dataset])
          srcFp = info.fingerprint
          srcRelOverride = info.tableName
        }

        const stepHash = canonicalStepHash(s, parentHashes, srcFp)
        parentHashes[s.id] = stepHash
        const cached = state.nodes.get(s.id)

        if (cached && cached.hash === stepHash && !cached.baseResult.error) {
          relMap[s.id] = cached.relName
          results[s.id] = cloneResult(cached.baseResult, { durationMs: 0, cached: true })
          continue
        }

        const relName = quote('flow_' + s.id + '_' + stepHash)
        const sql =
          s.kind === 'source' && srcRelOverride
            ? 'SELECT * FROM ' + srcRelOverride
            : bodySQL(s, tables, schemas(results), false, relMap)

        await q('CREATE OR REPLACE TEMP TABLE ' + relName + ' AS ' + sql)
        const fields = (await q('DESCRIBE ' + relName)).map(f => ({
          name: String(f.column_name),
          type: String(f.column_type),
        }))
        const info = await profileTable(q, relName, fields)

        // Drop previous version of this node only after the new table succeeds
        if (cached && cached.relName !== relName) {
          await q('DROP TABLE IF EXISTS ' + cached.relName).catch(() => {})
        }

        relMap[s.id] = relName
        const baseResult: Result = {
          ...info,
          alerts: [],
          durationMs: 0,
          cached: false,
        }
        results[s.id] = baseResult
        const diag = await joinDiagnostics(s, results, q, relMap)
        baseResult.alerts = diag.alerts
        baseResult.joinStats = diag.joinStats

        if (s.kind === 'chart') {
          const cols = displayCols(baseResult.fields)
          baseResult.chartRows = baseResult.fields.length
            ? await q('SELECT ' + cols + ' FROM ' + relName + ' LIMIT 200')
            : []
        }

        const durationMs = rounded(performance.now() - t0)
        baseResult.durationMs = durationMs
        state.nodes.set(s.id, { hash: stepHash, relName, baseResult: cloneResult(baseResult) })
        results[s.id] = cloneResult(baseResult)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (/Out of Memory|memory access out of bounds|RuntimeError/i.test(msg)) {
          await resetEngine()
          throw e
        }
        // Clear stale cache entry for failed node so downstream cannot read outdated table
        const prev = state.nodes.get(s.id)
        if (prev) {
          await q('DROP TABLE IF EXISTS ' + prev.relName).catch(() => {})
          state.nodes.delete(s.id)
        }
        results[s.id] = errorResult(msg, rounded(performance.now() - t0))
      }
    }

    // Garbage-collect deleted nodes from temp memory immediately
    for (const [id, entry] of Array.from(state.nodes.entries())) {
      if (!activeStepIds.has(id)) {
        await q('DROP TABLE IF EXISTS ' + entry.relName).catch(() => {})
        state.nodes.delete(id)
      }
    }
    // Garbage-collect unreferenced sources no longer in tables map
    for (const [key, entry] of Array.from(state.sources.entries())) {
      if (!Object.hasOwn(tables, key)) {
        await q('DROP TABLE IF EXISTS ' + entry.tableName).catch(() => {})
        if (entry.vfsName) await state.db.dropFile(entry.vfsName).catch(() => {})
        state.sources.delete(key)
      }
    }

    enrichPipelineDiagnostics(steps, results)

    const page = async (id: string, offset: number, size: number) => {
      const rel = relMap[id]
      const fields = results[id]?.fields || []
      if (!rel || !fields.length) return []
      return q(
        'SELECT ' +
          displayCols(fields) +
          ' FROM ' +
          rel +
          ' LIMIT ' +
          Math.max(1, Math.floor(size)) +
          ' OFFSET ' +
          Math.max(0, Math.floor(offset)),
      )
    }

    const queryPage = async (id: string, pq: PageQuery) => {
      const rel = relMap[id]
      const fields = results[id]?.fields || []
      if (!rel || !fields.length) return { rows: [], total: 0 }
      const needle = (pq.search || '').trim()
      const whereClause = needle
        ? ' WHERE ' +
          fields
            .map(f => 'contains(lower(COALESCE(CAST(' + quote(f.name) + " AS VARCHAR), '')), " + literal(needle.toLowerCase()) + ')')
            .join(' OR ')
        : ''
      const validSort = pq.sortCol && fields.some(f => f.name === pq.sortCol) ? pq.sortCol : ''
      const orderClause = validSort
        ? ' ORDER BY ' + quote(validSort) + ' ' + (pq.sortDir === 'DESC' ? 'DESC' : 'ASC') + ' NULLS LAST'
        : ''
      const total = needle
        ? num((await q('SELECT count(*) AS n FROM ' + rel + whereClause))[0]?.n)
        : results[id].count
      const rows = await q(
        'SELECT ' +
          displayCols(fields) +
          ' FROM ' +
          rel +
          whereClause +
          orderClause +
          ' LIMIT ' +
          Math.max(1, Math.floor(pq.size)) +
          ' OFFSET ' +
          Math.max(0, Math.floor(pq.offset)),
      )
      return { rows, total }
    }

    const exportRows = async (id: string, limit = 50000) => {
      const rel = relMap[id]
      const fields = results[id]?.fields || []
      if (!rel || !fields.length) return []
      return q('SELECT ' + displayCols(fields) + ' FROM ' + rel + ' LIMIT ' + Math.max(1, Math.floor(limit)))
    }

    const explain = async (id: string) => {
      const step = steps.find(x => x.id === id)
      if (!step) return ''
      try {
        const sql =
          step.kind === 'source' && step.cfg.dataset && state.sources.has(step.cfg.dataset)
            ? 'SELECT * FROM ' + state.sources.get(step.cfg.dataset)!.tableName
            : bodySQL(step, tables, schemas(results), false, relMap)
        const rows = await q('EXPLAIN ' + sql)
        return (
          'DuckDB-WASM (' +
          state.bundleName.toUpperCase() +
          ' bundle · cached=' +
          String(!!results[id]?.cached) +
          ')\n\n' +
          rows.map(r => String(r.explain_value ?? '')).join('\n')
        )
      } catch (e) {
        return 'EXPLAIN unavailable: ' + (e instanceof Error ? e.message : String(e))
      }
    }

    return {
      results,
      page,
      queryPage,
      exportRows,
      explain,
      close: async () => {
        // Persistent cached session stays alive across runs; orphan tables are already cleaned above.
      },
    }
  } catch (e) {
    throw e
  }
}
