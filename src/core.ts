/** Pure graph, 11-operator SQL compiler, cardinality/trap diagnostics, and validators. Zero DOM or DB dependencies. */
export type Kind =
  | 'source'
  | 'filter'
  | 'join'
  | 'dedup'
  | 'aggregate'
  | 'select'
  | 'derive'
  | 'sort'
  | 'union'
  | 'sql'
  | 'chart'

export type Plot = 'bar' | 'horizontal' | 'line' | 'area' | 'scatter' | 'donut'
export type ChartPalette = 'observable10' | 'okabe-ito'
export type NumberFormat = 'auto' | 'compact' | 'currency' | 'percent'
export type Scalar = string | number | boolean | null
export type Row = Record<string, Scalar>
export type Column = { name: string; type: string }
export type TopValue = { value: string; count: number; pct: number }

export type Profile = Column & {
  nulls: number
  distinct: number
  bins: number[]
  min?: string | null
  max?: string | null
  mean?: number | null
  median?: string | null
  q25?: string | null
  q75?: string | null
  std?: number | null
  topValues?: TopValue[]
}

export type SourceFormat = 'csv' | 'parquet' | 'json'
export type SourceData = {
  name: string
  rows?: Row[]
  bytes?: Uint8Array
  format?: SourceFormat
  fields?: string[]
  fingerprint?: string
}

export type FilterRule = { column: string; op: string; value?: string }
export type JoinKeyPair = { left: string; right: string }
export type AggMetric = { fn: string; column?: string; alias?: string }
export type SelectCol = { source: string; alias?: string; cast?: string; included?: boolean }
export type SortRule = { column: string; dir: 'ASC' | 'DESC' }

export type Config = {
  dataset?: string
  // Filter (legacy single-rule + v2 multi-rule)
  column?: string
  op?: string
  value?: string
  logic?: 'AND' | 'OR'
  rules?: FilterRule[]
  // Join (legacy single-key + v2 composite + SEMI/ANTI)
  left?: string
  right?: string
  joinKeys?: JoinKeyPair[]
  mode?: string
  dedup?: boolean
  dedupOrder?: string
  dedupDir?: 'ASC' | 'DESC'
  // Dedup node
  keys?: string[]
  orderBy?: string
  orderDir?: 'ASC' | 'DESC'
  // Aggregate (legacy single + v2 multi-group/multi-metric)
  group?: string
  groups?: string[]
  metric?: string
  fn?: string
  alias?: string
  metrics?: AggMetric[]
  // Select / Project node
  columns?: SelectCol[]
  drop?: string[]
  // Derive node
  expr?: string
  // Sort / Limit node
  sortBy?: SortRule[]
  offset?: number
  // Union node
  unionMode?: 'ALL' | 'DISTINCT'
  // Custom SQL node
  query?: string
  // Chart node
  x?: string
  y?: string
  color?: string
  order?: string
  limit?: number
  scaleMax?: number
  title?: string
  subtitle?: string
  plot?: Plot
  palette?: ChartPalette
  format?: NumberFormat
  currency?: 'USD' | 'EUR'
  decal?: boolean
  showLegend?: boolean
}

export type Step = {
  id: string
  kind: Kind
  label: string
  x: number
  y: number
  inputs: string[]
  cfg: Config
}

export type Tables = Record<string, SourceData>
export type Duplicate = { key: string; matches: number; extra: number }
export type JoinCardinality = '1:1' | 'N:1' | '1:N' | 'M:N'

export type JoinStats = {
  cardinality: JoinCardinality
  leftRows: number
  rightRows: number
  leftDistinct: number
  rightDistinct: number
  leftNullKeys: number
  rightNullKeys: number
  leftUnmatched: number
  rightUnmatched: number
  maxLeftMult: number
  maxRightMult: number
  fanoutRatio: number
}

export type AlertKind = 'fan' | 'drop' | 'null' | 'null_key' | 'empty' | 'chasm' | 'inflated'
export type Alert = {
  kind: AlertKind
  severity?: 'warn' | 'error' | 'info'
  text: string
  percent: number
  details: string
  keys?: Duplicate[]
  suggestion?: string
}

export type Result = {
  count: number
  rows: Row[]
  fields: Profile[]
  alerts: Alert[]
  error?: string
  chartRows?: Row[]
  joinStats?: JoinStats
  durationMs?: number
  cached?: boolean
  droppedColumns?: string[]
}

export type Results = Record<string, Result>

export type PageQuery = {
  offset: number
  size: number
  search?: string
  sortCol?: string
  sortDir?: 'ASC' | 'DESC'
}

export type PageResult = {
  rows: Row[]
  total: number
}

export type Session = {
  results: Results
  page: (id: string, offset: number, size: number) => Promise<Row[]>
  queryPage?: (id: string, query: PageQuery) => Promise<PageResult>
  exportRows?: (id: string, limit?: number) => Promise<Row[]>
  explain?: (id: string) => Promise<string>
  close: () => Promise<void>
}

export type Execution = (steps: Step[], tables: Tables) => Promise<Session>

export const kindList: Kind[] = [
  'source', 'filter', 'join', 'dedup', 'aggregate', 'select', 'derive', 'sort', 'union', 'sql', 'chart',
]
export const opList = [
  '=', '!=', '>', '>=', '<', '<=', 'contains', 'starts_with', 'ends_with', 'IN', 'NOT IN', 'IS NULL', 'IS NOT NULL',
]
export const joins = ['INNER', 'LEFT', 'RIGHT', 'FULL', 'SEMI', 'ANTI']
export const aggs = ['SUM', 'AVG', 'COUNT', 'COUNT_DISTINCT', 'MIN', 'MAX', 'MEDIAN', 'STDDEV', 'STRING_AGG']
export const castTypes = ['', 'VARCHAR', 'BIGINT', 'DOUBLE', 'BOOLEAN', 'DATE', 'TIMESTAMP']
export const plots: Plot[] = ['bar', 'horizontal', 'line', 'area', 'scatter', 'donut']

export const isNumber = (type: string) => /INT|FLOAT|DECIMAL|DOUBLE|REAL|NUMERIC|HUGE/i.test(type)
export const isDate = (type: string) => /DATE|TIMESTAMP|TIME/i.test(type)
export const isBoolean = (type: string) => /BOOL/i.test(type)
export const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'
export const literal = (s: string) => "'" + s.replaceAll("'", "''") + "'"
export const relation = (id: string) => quote('flow_' + id)
export const need = (kind: Kind) => (kind === 'source' ? 0 : kind === 'join' || kind === 'union' ? 2 : 1)
export const maxInputs = (kind: Kind) => (kind === 'source' ? 0 : kind === 'join' || kind === 'union' || kind === 'sql' ? 2 : 1)
export const rounded = (n: number) => Math.round(n * 100) / 100
export const selfLabel = (s: Step) => (s.kind === 'chart' ? s.cfg.title || s.label : s.label)

export function isValidKind(kind: unknown): kind is Kind {
  return typeof kind === 'string' && (kindList as string[]).includes(kind)
}

export function ready(s: Step) {
  const req = need(s.kind)
  return s.inputs.length >= req && s.inputs.slice(0, req).every(Boolean)
}

export function topological(steps: Step[], strict = true) {
  const lookup = new Map(steps.map(s => [s.id, s]))
  if (lookup.size !== steps.length) throw Error('Duplicate node ID')
  const order: Step[] = []
  const active = new Set<string>()
  const done = new Set<string>()
  function visit(id: string) {
    if (done.has(id)) return
    if (active.has(id)) throw Error('Cycle detected. Connect downstream nodes only.')
    const step = lookup.get(id)
    if (!step) throw Error('Missing input: ' + id)
    if (strict && !ready(step)) throw Error('Connect all inputs on ' + step.label)
    active.add(id)
    for (const source of step.inputs) if (source) visit(source)
    active.delete(id)
    done.add(id)
    order.push(step)
  }
  for (const s of steps) visit(s.id)
  return order
}

export function connect(steps: Step[], source: string, target: string, port: number) {
  const next = steps.map(s => {
    if (s.id !== target) return s
    const slots = maxInputs(s.kind)
    if (port < 0 || port >= slots) throw Error('Not an input port')
    const len = Math.max(need(s.kind), s.inputs.length, port + 1)
    const inputs = Array.from({ length: len }, (_, i) => (i === port ? source : s.inputs[i] || ''))
    while (inputs.length > need(s.kind) && !inputs[inputs.length - 1]) inputs.pop()
    return { ...s, inputs }
  })
  if (!next.some(s => s.id === target)) throw Error('Missing target')
  topological(next, false)
  return next
}

export function normalizeFilterRules(c: Config): FilterRule[] {
  if (c.rules && c.rules.length) return c.rules
  if (c.column || c.op) return [{ column: c.column || '', op: c.op || '=', value: c.value ?? '' }]
  return []
}

export function normalizeJoinKeys(c: Config): JoinKeyPair[] {
  if (c.joinKeys && c.joinKeys.length) return c.joinKeys
  if (c.left || c.right) return [{ left: c.left || '', right: c.right || '' }]
  return []
}

export function normalizeAggGroups(c: Config): string[] {
  if (c.groups && c.groups.length) return c.groups.filter(Boolean)
  return c.group ? [c.group] : []
}

export function aggregateName(c: Config) {
  return c.alias?.trim() || ((c.fn || 'SUM').toLowerCase() + '_' + (c.metric || 'rows'))
}

export function normalizeAggMetrics(c: Config): AggMetric[] {
  if (c.metrics && c.metrics.length) {
    return c.metrics.map(m => ({
      fn: m.fn || 'SUM',
      column: m.column || '',
      alias: m.alias?.trim() || ((m.fn || 'SUM').toLowerCase() + '_' + (m.column || 'rows')),
    }))
  }
  return [{ fn: c.fn || 'SUM', column: c.metric || '', alias: aggregateName(c) }]
}

export function inferAxes(fields: Column[]) {
  const nonId = (f: Column) => !/(^id$|_id$|^id_)/i.test(f.name)
  const y = fields.find(f => isNumber(f.type) && nonId(f)) || fields.find(f => isNumber(f.type))
  const x =
    fields.find(f => isDate(f.type)) ||
    fields.find(f => !isNumber(f.type) && nonId(f)) ||
    fields.find(f => f !== y) ||
    fields[0]
  return { x: x?.name || '', y: y?.name || '' }
}

export function resolveChart(c: Config, fields: Column[]) {
  const defaults = inferAxes(fields)
  const x = fields.some(f => f.name === c.x) ? c.x! : defaults.x
  const y = fields.some(f => f.name === c.y && isNumber(f.type)) ? c.y! : defaults.y
  const color = fields.some(f => f.name === c.color) ? c.color! : ''
  const plot: Plot = (plots as string[]).includes(c.plot || '') ? c.plot! : 'bar'
  const palette: ChartPalette = c.palette === 'okabe-ito' ? 'okabe-ito' : 'observable10'
  const format: NumberFormat = ['auto', 'compact', 'currency', 'percent'].includes(c.format || '')
    ? (c.format as NumberFormat)
    : /revenue|amount|price|cost|spend|mrr|arr|sales|profit/i.test(y)
      ? 'currency'
      : 'auto'
  return {
    x,
    y,
    color,
    limit: Math.max(1, Math.min(200, Math.floor(c.limit || 12))),
    order: c.order === 'ASC' ? 'ASC' : 'DESC',
    plot,
    palette,
    format,
    currency: c.currency === 'EUR' ? ('EUR' as const) : ('USD' as const),
    decal: !!c.decal,
    showLegend: c.showLegend ?? !!color,
  }
}

function textValue(value: Scalar) {
  if (value == null) return 'NULL'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw Error('Non-finite number in input')
    return String(value)
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  return literal(value)
}

export function sourceSQL(data: SourceData, inline = true, key = '') {
  if (!data) throw Error('Choose a source file or demo dataset.')
  if (!inline) return 'SELECT * FROM ' + quote('input_' + key)
  if (data.bytes || !data.rows) {
    const reader =
      data.format === 'parquet'
        ? 'read_parquet'
        : data.format === 'json'
          ? 'read_json_auto'
          : 'read_csv_auto'
    return 'SELECT * FROM ' + reader + '(' + literal(data.name) + ')'
  }
  const names = data.fields || Object.keys(data.rows[0] || {})
  if (!data.rows.length || !names.length) throw Error('No sample rows')
  return (
    'SELECT * FROM (VALUES\n    ' +
    data.rows.map(r => '(' + names.map(n => textValue(r[n])).join(', ') + ')').join(',\n    ') +
    '\n  ) AS data(' +
    names.map(quote).join(', ') +
    ')'
  )
}

export function safeExpression(sql = '') {
  // Scalar-only field, not a script console. Reject queries, table functions, comments and statement separators.
  const text = sql.trim()
  const code = text.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, '0')
  if (
    !text ||
    text.length > 2048 ||
    /['";]|--|\/\*|\*\/|[{}]|\b(from|select|union|with|copy|load|attach|detach|call|pragma|set|insert|delete|drop|update|alter|install|create|export|import|execute|query|current_setting|nextval|setseed|glob|read_\w+|write_\w+|http\w*)\b/i.test(
      code,
    )
  ) {
    throw Error('Enter one scalar SQL expression, without scripts or subqueries.')
  }
  let depth = 0
  for (const ch of code) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (depth < 0 || (ch === ',' && depth === 0)) throw Error('Expected one scalar expression')
  }
  if (depth !== 0) throw Error('Unbalanced parentheses')
  return text
}

export function safeCustomSQL(sql = '') {
  const raw = sql.trim().replace(/;\s*$/, '')
  if (!raw) throw Error('Enter a SELECT query referencing "input" (and optional "right_input").')
  if (raw.length > 8192) throw Error('Custom SQL query exceeds 8,192 characters.')
  // Strip quoted strings and identifiers to check structural tokens safely
  const stripped = raw.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, "''")
  if (/--|\/\*|\*\//.test(stripped)) throw Error('SQL comments are not allowed inside Custom SQL nodes.')
  if (stripped.includes(';')) throw Error('Enter a single SELECT statement without semicolons.')
  if (!/^(select|with)\b/i.test(stripped.trim())) {
    throw Error('Custom SQL must begin with SELECT or WITH.')
  }
  if (
    /\b(copy|attach|detach|pragma|call|set|load|install|create|drop|alter|insert|update|delete|merge|truncate|export|import|execute|checkpoint|vacuum|force|duckdb_secrets|current_setting|glob|read_\w+|write_\w+|parquet_\w+|csv_\w+|json_execute\w*)\b/i.test(
      stripped,
    )
  ) {
    throw Error('Custom SQL is read-only. DDL, DML, extensions, and external readers are blocked.')
  }
  if (/(https?:|s3:|gs:|hf:|opfs:|file:)\/\//i.test(raw)) {
    throw Error('External URLs and filesystem paths are blocked in Custom SQL.')
  }
  let depth = 0
  for (const ch of stripped) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (depth < 0) throw Error('Unbalanced parentheses in Custom SQL.')
  }
  if (depth !== 0) throw Error('Unbalanced parentheses in Custom SQL.')
  return raw
}

export function required(s?: string) {
  if (!s) throw Error('Choose the required columns.')
  return s
}

export function uniqueRight(left: Column[], right: Column[]) {
  const used = new Set(left.map(f => f.name.toLowerCase()))
  return right.map(f => {
    let name = f.name
    let i = 0
    while (used.has(name.toLowerCase())) name = f.name + '_right' + (++i > 1 ? i : '')
    used.add(name.toLowerCase())
    return { ...f, name }
  })
}

export function dedupSQL(table: string, keys: string | string[], orderBy?: string, orderDir: 'ASC' | 'DESC' = 'ASC') {
  const keyList = (Array.isArray(keys) ? keys : [keys]).filter(Boolean)
  if (!keyList.length) return '(SELECT DISTINCT * FROM ' + table + ')'
  const keyCols = keyList.map(quote).join(', ')
  if (orderBy) {
    const dir = orderDir === 'DESC' ? 'DESC' : 'ASC'
    return (
      '(SELECT * FROM ' +
      table +
      ' QUALIFY ROW_NUMBER() OVER (PARTITION BY ' +
      keyCols +
      ' ORDER BY ' +
      quote(orderBy) +
      ' ' +
      dir +
      ' NULLS LAST) = 1)'
    )
  }
  // Pick deterministically by all fields rather than relying on scan order.
  return '(SELECT DISTINCT ON (' + keyCols + ') * FROM (SELECT * FROM ' + table + ' ORDER BY ALL) AS sorted_keys)'
}

export function formatTypedLiteral(raw: string, colType?: string): string {
  const trimmed = raw.trim()
  if (colType && isNumber(colType) && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed) && Number.isFinite(Number(trimmed))) {
    return trimmed
  }
  if (colType && isBoolean(colType) && /^(true|false)$/i.test(trimmed)) {
    return trimmed.toUpperCase()
  }
  return literal(raw)
}

function renderFilterRule(rule: FilterRule, leftCols: Column[]): string {
  const colName = required(rule.column)
  const col = quote(colName)
  const op = required(rule.op)
  if (!opList.includes(op)) throw Error('Unknown comparison')
  if (op === 'IS NULL' || op === 'IS NOT NULL') return col + ' ' + op
  const colType = leftCols.find(f => f.name === colName)?.type
  const rawVal = rule.value ?? ''
  if (op === 'contains') return 'contains(CAST(' + col + ' AS VARCHAR), ' + literal(rawVal) + ')'
  if (op === 'starts_with') return 'starts_with(CAST(' + col + ' AS VARCHAR), ' + literal(rawVal) + ')'
  if (op === 'ends_with') return 'ends_with(CAST(' + col + ' AS VARCHAR), ' + literal(rawVal) + ')'
  if (op === 'IN' || op === 'NOT IN') {
    const items = rawVal
      .split(',')
      .map(v => v.trim())
      .filter(v => v.length > 0)
    if (!items.length) throw Error('Enter one or more comma-separated values for ' + op + '.')
    return col + ' ' + op + ' (' + items.map(item => formatTypedLiteral(item, colType)).join(', ') + ')'
  }
  return col + ' ' + op + ' ' + formatTypedLiteral(rawVal, colType)
}

function renderAggMetric(m: AggMetric): string {
  const fn = m.fn || 'SUM'
  if (!aggs.includes(fn)) throw Error('Unknown metric')
  const alias = quote(m.alias?.trim() || (fn.toLowerCase() + '_' + (m.column || 'rows')))
  if (fn === 'COUNT') {
    const arg = m.column ? quote(m.column) : '*'
    return 'COUNT(' + arg + ') AS ' + alias
  }
  const col = quote(required(m.column))
  if (fn === 'COUNT_DISTINCT') return 'COUNT(DISTINCT ' + col + ') AS ' + alias
  if (fn === 'STRING_AGG') return "STRING_AGG(DISTINCT CAST(" + col + " AS VARCHAR), ', ' ORDER BY CAST(" + col + " AS VARCHAR)) AS " + alias
  return fn + '(' + col + ') AS ' + alias
}

export function bodySQL(
  s: Step,
  tables: Tables,
  schema: Record<string, Column[]>,
  inline = false,
  relNames?: Record<string, string>,
) {
  if (!ready(s)) throw Error('Connect ' + need(s.kind) + ' input(s) to ' + s.label)
  const c = s.cfg
  const [l, r] = s.inputs
  const rel = (id: string) => (relNames && relNames[id] ? relNames[id] : relation(id))
  const a = l ? rel(l) : ''
  const b = r ? rel(r) : ''
  const left = schema[l] || []
  const right = schema[r] || []

  switch (s.kind) {
    case 'source':
      return sourceSQL(tables[required(c.dataset)], inline, c.dataset)

    case 'filter': {
      const rules = normalizeFilterRules(c)
      if (!rules.length) throw Error('Add at least one filter condition.')
      const logic = c.logic === 'OR' ? ' OR ' : ' AND '
      const exprs = rules.map(rule => renderFilterRule(rule, left))
      return 'SELECT * FROM ' + a + '\nWHERE ' + exprs.join(logic)
    }

    case 'join': {
      const mode = c.mode || 'LEFT'
      if (!joins.includes(mode)) throw Error('Unknown join mode')
      const pairs = normalizeJoinKeys(c)
      if (!pairs.length) throw Error('Choose join keys.')
      const onClause = pairs
        .map(p => 'l.' + quote(required(p.left)) + ' = r.' + quote(required(p.right)))
        .join(' AND ')
      if (mode === 'SEMI' || mode === 'ANTI') {
        return 'SELECT l.*\nFROM ' + a + ' AS l\n' + mode + ' JOIN ' + b + ' AS r ON ' + onClause
      }
      const renamed = uniqueRight(left, right)
      const cols = right.length
        ? right.map((f, i) => 'r.' + quote(f.name) + ' AS ' + quote(renamed[i].name)).join(', ')
        : 'r.*'
      const source = c.dedup
        ? dedupSQL(b, pairs.map(p => p.right), c.dedupOrder, c.dedupDir || 'ASC')
        : b
      return 'SELECT l.*, ' + cols + '\nFROM ' + a + ' AS l\n' + mode + ' JOIN ' + source + ' AS r ON ' + onClause
    }

    case 'dedup': {
      const keys = (c.keys || []).filter(Boolean)
      if (!keys.length) return 'SELECT DISTINCT *\nFROM ' + a
      if (c.orderBy) {
        const dir = c.orderDir === 'DESC' ? 'DESC' : 'ASC'
        return (
          'SELECT *\nFROM ' +
          a +
          '\nQUALIFY ROW_NUMBER() OVER (PARTITION BY ' +
          keys.map(quote).join(', ') +
          ' ORDER BY ' +
          quote(c.orderBy) +
          ' ' +
          dir +
          ' NULLS LAST) = 1'
        )
      }
      return (
        'SELECT DISTINCT ON (' +
        keys.map(quote).join(', ') +
        ') *\nFROM (SELECT * FROM ' +
        a +
        ' ORDER BY ALL) AS dedup_sorted'
      )
    }

    case 'aggregate': {
      const groups = normalizeAggGroups(c)
      const metrics = normalizeAggMetrics(c)
      const selectParts = [...groups.map(quote), ...metrics.map(renderAggMetric)]
      return (
        'SELECT ' +
        selectParts.join(', ') +
        '\nFROM ' +
        a +
        (groups.length ? '\nGROUP BY ' + groups.map(quote).join(', ') : '')
      )
    }

    case 'select': {
      if (c.columns && c.columns.length) {
        const active = c.columns.filter(col => col.included !== false && col.source)
        if (!active.length) throw Error('Keep at least one column in Select.')
        const exprs = active.map(col => {
          const src = quote(col.source)
          const casted = col.cast && castTypes.includes(col.cast) ? 'CAST(' + src + ' AS ' + col.cast + ')' : src
          const alias = col.alias?.trim()
          return alias && alias !== col.source ? casted + ' AS ' + quote(alias) : col.cast ? casted + ' AS ' + src : src
        })
        return 'SELECT ' + exprs.join(', ') + '\nFROM ' + a
      }
      if (c.drop && c.drop.length) {
        return 'SELECT * EXCLUDE (' + c.drop.map(quote).join(', ') + ')\nFROM ' + a
      }
      return 'SELECT *\nFROM ' + a
    }

    case 'derive':
      return 'SELECT *, (' + safeExpression(c.expr) + ') AS ' + quote(required(c.alias?.trim())) + '\nFROM ' + a

    case 'sort': {
      const rules = (c.sortBy || []).filter(rule => rule.column)
      const orderPart = rules.length
        ? '\nORDER BY ' + rules.map(rule => quote(rule.column) + ' ' + (rule.dir === 'DESC' ? 'DESC' : 'ASC') + ' NULLS LAST').join(', ')
        : ''
      const lim = c.limit && Number.isFinite(c.limit) && c.limit > 0 ? '\nLIMIT ' + Math.floor(c.limit) : ''
      const off = c.offset && Number.isFinite(c.offset) && c.offset > 0 ? '\nOFFSET ' + Math.floor(c.offset) : ''
      return 'SELECT * FROM ' + a + orderPart + lim + off
    }

    case 'union': {
      const op = c.unionMode === 'DISTINCT' ? 'UNION BY NAME' : 'UNION ALL BY NAME'
      return 'SELECT * FROM ' + a + '\n' + op + '\nSELECT * FROM ' + b
    }

    case 'sql': {
      const cleaned = safeCustomSQL(c.query)
      const cteBindings = ['"input" AS (SELECT * FROM ' + a + ')']
      if (b) cteBindings.push('"right_input" AS (SELECT * FROM ' + b + ')')
      return 'WITH ' + cteBindings.join(',\n') + '\nSELECT * FROM (\n  ' + cleaned.replaceAll('\n', '\n  ') + '\n) AS _custom_sql'
    }

    case 'chart': {
      const chart = resolveChart(c, left)
      return (
        'SELECT * FROM ' +
        a +
        (chart.y ? '\nORDER BY ' + quote(chart.y) + ' ' + chart.order + ' NULLS LAST' + (chart.x ? ', ' + quote(chart.x) : '') : '') +
        '\nLIMIT ' +
        chart.limit
      )
    }
  }
}

export function compile(steps: Step[], tables: Tables, schema: Record<string, Column[]>, target?: string) {
  const sorted = topological(steps, false)
  const wanted = new Set<string>()
  function include(id: string) {
    if (wanted.has(id)) return
    const step = steps.find(s => s.id === id)
    if (!step) throw Error('Missing output')
    wanted.add(id)
    step.inputs.filter(Boolean).forEach(include)
  }
  if (target) include(target)
  const nodes = target ? sorted.filter(s => wanted.has(s.id)) : sorted
  if (!nodes.length) throw Error('Add a source to start.')
  const ctes = nodes.map(s => relation(s.id) + ' AS (\n  ' + bodySQL(s, tables, schema, true).replaceAll('\n', '\n  ') + '\n)')
  const used = new Set(nodes.flatMap(s => s.inputs))
  const outputs = nodes.filter(s => !used.has(s.id))
  const names = new Set<string>()
  for (const s of nodes) {
    if (s.kind === 'source' && tables[s.cfg.dataset!]?.bytes) {
      const name = tables[s.cfg.dataset!].name
      if (name.includes('/') || name.includes('\\') || name.includes(':') || /[*?[\]]/.test(name)) {
        throw Error('Use plain local filenames without glob syntax.')
      }
      const key = nodes.find(n => n.kind === 'source' && tables[n.cfg.dataset!]?.name === name)!.cfg.dataset
      if (names.has(name) && key !== s.cfg.dataset) {
        throw Error('Use distinct filenames for different uploaded files.')
      }
      names.add(name)
    }
  }
  const header = names.size
    ? '-- Place these files next to this script: ' + Array.from(names).join(', ').replace(/[\r\n]/g, ' ') + '\n'
    : ''
  const queries = outputs.map(s => 'WITH ' + ctes.join(',\n') + '\nSELECT * FROM ' + relation(s.id) + ';')
  const sql = header + queries.join('\n\n')
  const python =
    '# pip install duckdb\n# Run from the folder containing your local source files.\nimport duckdb\n\ncon = duckdb.connect(":memory:")\nqueries = ' +
    JSON.stringify(queries, null, 2) +
    '\nfor index, query in enumerate(queries, 1):\n    print(f"Output {index}")\n    con.sql(query).show()\ncon.close()\n'
  return { sql, python }
}

export function classifyCardinality(
  leftNonNull: number,
  leftDistinct: number,
  rightNonNull: number,
  rightDistinct: number,
): JoinCardinality {
  const leftUnique = leftNonNull === 0 || leftNonNull === leftDistinct
  const rightUnique = rightNonNull === 0 || rightNonNull === rightDistinct
  if (leftUnique && rightUnique) return '1:1'
  if (!leftUnique && rightUnique) return 'N:1'
  if (leftUnique && !rightUnique) return '1:N'
  return 'M:N'
}

export function diagnose(args: {
  left: number
  output: number
  kind: Kind
  missing?: number
  unmatched?: number
  keys?: Duplicate[]
  nullFields?: string[]
  joinStats?: JoinStats
}) {
  const { left, output, kind, keys = [], nullFields = [], joinStats } = args
  const alerts: Alert[] = []
  if (!left) return alerts

  if (kind === 'join' && output > left && keys.length) {
    const percent = rounded(((output - left) * 100) / left)
    alerts.push({
      kind: 'fan',
      severity: 'warn',
      percent,
      text: '+' + percent + '% fan-out',
      keys,
      details:
        'Duplicate keys expanded ' +
        left.toLocaleString('en-US') +
        ' left rows to ' +
        output.toLocaleString('en-US') +
        '. Downstream SUM/AVG/COUNT aggregates can double-count rows.',
      suggestion: 'Deduplicate right keys (lookup table) or Pre-Aggregate right table to left grain before joining.',
    })
  }

  if (kind === 'join' && joinStats) {
    const totalNullKeys = joinStats.leftNullKeys + joinStats.rightNullKeys
    if (totalNullKeys > 0) {
      const pct = rounded((Math.max(joinStats.leftNullKeys, joinStats.rightNullKeys) * 100) / Math.max(1, left))
      const parts: string[] = []
      if (joinStats.leftNullKeys > 0) parts.push(joinStats.leftNullKeys.toLocaleString('en-US') + ' left')
      if (joinStats.rightNullKeys > 0) parts.push(joinStats.rightNullKeys.toLocaleString('en-US') + ' right')
      alerts.push({
        kind: 'null_key',
        severity: 'warn',
        percent: pct,
        text: 'NULL join keys · ' + totalNullKeys.toLocaleString('en-US'),
        details: 'Equality joins never match NULL keys (' + parts.join(', ') + ' rows with NULL keys).',
        suggestion: 'Filter or coalesce NULL keys upstream, or use an ANTI JOIN to inspect orphaned rows.',
      })
    }
  }

  if ((kind === 'filter' || kind === 'join') && output === 0 && left > 0) {
    alerts.push({
      kind: 'empty',
      severity: 'error',
      percent: 100,
      text: '0 rows output',
      details: 'All ' + left.toLocaleString('en-US') + ' input rows were eliminated at this ' + kind + ' step.',
      suggestion: 'Inspect filter predicates or join key types/values for mismatches.',
    })
  }

  const lost = args.missing ?? Math.max(0, left - output)
  if ((kind === 'join' || kind === 'filter' || kind === 'dedup') && lost > 0) {
    const percent = rounded((lost * 100) / left)
    alerts.push({
      kind: 'drop',
      severity: percent >= 95 ? 'warn' : 'info',
      percent,
      text: percent + '% row drop',
      details: lost.toLocaleString('en-US') + ' of ' + left.toLocaleString('en-US') + ' input rows did not survive this ' + kind + '.',
    })
  }

  if (kind === 'join' && nullFields.length && args.unmatched) {
    const percent = rounded((args.unmatched * 100) / left)
    alerts.push({
      kind: 'null',
      severity: 'info',
      percent,
      text: 'NULL spike · ' + percent + '%',
      details: args.unmatched.toLocaleString('en-US') + ' unmatched left rows introduced NULL values in ' + nullFields.slice(0, 5).join(', ') + (nullFields.length > 5 ? '…' : '') + '.',
    })
  }

  return alerts
}

export const errorResult = (message: string, durationMs = 0): Result => ({
  rows: [],
  count: 0,
  fields: [],
  alerts: [],
  error: message,
  durationMs,
})

export function schemas(results: Results) {
  return Object.fromEntries(Object.entries(results).map(([id, r]) => [id, r.fields]))
}

export function histogram(rows: Row[], f: Column) {
  const vals = rows.map(r => r[f.name]).filter(v => v != null)
  const bins = Array<number>(12).fill(0)
  if (isNumber(f.type) && vals.length) {
    const ns = vals.map(Number).filter(Number.isFinite)
    if (ns.length) {
      const min = Math.min(...ns)
      const max = Math.max(...ns)
      for (const v of ns) bins[Math.min(11, Math.floor((12 * (v - min)) / (max - min || 1)))]++
    }
  } else {
    const map = new Map<Scalar, number>()
    for (const v of vals) map.set(v, (map.get(v) || 0) + 1)
    Array.from(map.values())
      .sort((a, b) => b - a)
      .slice(0, 12)
      .forEach((n, i) => {
        bins[i] = n
      })
  }
  return bins
}

export function computeTopValues(rows: Row[], colName: string, limit = 5): TopValue[] {
  const counts = new Map<string, number>()
  let nonNull = 0
  for (const r of rows) {
    const v = r[colName]
    if (v == null) continue
    nonNull++
    const key = String(v)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  if (!nonNull) return []
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([value, count]) => ({ value, count, pct: rounded((count * 100) / nonNull) }))
}

export function computeNumericStats(rows: Row[], f: Column) {
  const vals = rows.map(r => r[f.name]).filter(v => v != null)
  if (!vals.length) return {}
  if (isNumber(f.type)) {
    const ns = vals.map(Number).filter(Number.isFinite).sort((a, b) => a - b)
    if (!ns.length) return {}
    const n = ns.length
    const mean = ns.reduce((a, b) => a + b, 0) / n
    const variance = n > 1 ? ns.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (n - 1) : 0
    const quantile = (p: number) => {
      const idx = (n - 1) * p
      const lo = Math.floor(idx)
      const hi = Math.ceil(idx)
      const val = lo === hi ? ns[lo] : ns[lo] + (ns[hi] - ns[lo]) * (idx - lo)
      return String(rounded(val))
    }
    return {
      min: String(rounded(ns[0])),
      max: String(rounded(ns[n - 1])),
      mean: rounded(mean),
      std: rounded(Math.sqrt(variance)),
      q25: quantile(0.25),
      median: quantile(0.5),
      q75: quantile(0.75),
    }
  }
  const strs = vals.map(String).sort()
  return { min: strs[0], max: strs[strs.length - 1] }
}

/** Stable FNV-1a 32-bit hash (used for Merkle content-hash caching without async crypto). */
export function hashString(input: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36).padStart(7, '0')
}

export function canonicalStepHash(step: Step, parentHashes: Record<string, string>, sourceFingerprint = ''): string {
  // Exclude purely cosmetic fields (x, y, label, chart palette/theme/subtitle/decal/plot) so visual edits never re-run SQL!
  const c = step.cfg
  const semanticCfg =
    step.kind === 'chart'
      ? { x: c.x, y: c.y, color: c.color, order: c.order, limit: c.limit }
      : c
  return hashString(
    JSON.stringify({
      kind: step.kind,
      inputs: step.inputs.map(id => (id ? parentHashes[id] || id : '')),
      cfg: semanticCfg,
      src: step.kind === 'source' ? sourceFingerprint : '',
    }),
  )
}
