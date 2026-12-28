/** Upgraded 5-tab WAI-ARIA Node Inspector: Search/Sort Preview, Cardinality Diagnostics & Column Explorer, Before/After Diff, SQL & EXPLAIN Waterfall, and 4-Class Column Lineage. */
import type { Profile, Result, Results, Row, Step, Tables } from './core.ts'
import {
  aggs,
  castTypes,
  isNumber,
  joins,
  normalizeAggGroups,
  normalizeAggMetrics,
  normalizeFilterRules,
  normalizeJoinKeys,
  opList,
  resolveChart,
  rounded,
  schemas,
  selfLabel,
  topological,
} from './core.ts'
import type { NodeDiff, PipelineSnapshot } from './diff.ts'
import { compareSnapshot } from './diff.ts'
import { exportFriendlySQL } from './exports.ts'
import type { ColumnTrace } from './lineage.ts'
import { buildColumnEdges } from './lineage.ts'
import { button, distribution, esc, icon, initials, number, opts, renderDataRow, switcher } from './view.ts'

export type Tab = 'Preview' | 'Diagnostics' | 'Diff' | 'Compiled SQL' | 'Lineage'

export type InspectorState = {
  tab: Tab
  page: number
  pageTotal: number
  rows: Row[]
  showConfig: boolean
  search: string
  sortCol: string
  sortDir: 'ASC' | 'DESC'
  baseline: PipelineSnapshot | null
  explainText: string
  trace: ColumnTrace | null
}

const selectField = (label: string, field: string, options: string, extra = '') =>
  '<label><span>' +
  esc(label) +
  '</span><select data-cfg="' +
  esc(field) +
  '" aria-label="' +
  esc(label) +
  '" ' +
  extra +
  '>' +
  options +
  '</select></label>'

const inputField = (label: string, field: string, value: unknown, type = 'text', extra = '', cls = '') =>
  '<label class="' +
  esc(cls || (field === 'expr' ? 'wide' : '')) +
  '"><span>' +
  esc(label) +
  '</span><input aria-label="' +
  esc(label) +
  '" data-cfg="' +
  esc(field) +
  '" type="' +
  type +
  '" value="' +
  esc(value) +
  '" ' +
  extra +
  ' /></label>'

export function configure(s: Step, results: Results, tables: Tables) {
  const c = s.cfg
  const fields = results[s.inputs[0]]?.fields || []
  const cols = fields.map(f => f.name)
  const nums = fields.filter(f => isNumber(f.type)).map(f => f.name)
  const other = (results[s.inputs[1]]?.fields || []).map(f => f.name)
  let body = ''

  switch (s.kind) {
    case 'source':
      body =
        selectField(
          'Dataset',
          'dataset',
          '<option value="">Select dataset…</option>' +
            Object.keys(tables)
              .map(
                key =>
                  '<option value="' +
                  esc(key) +
                  '" ' +
                  (c.dataset === key ? 'selected' : '') +
                  '>' +
                  esc(tables[key].name) +
                  '</option>',
              )
              .join(''),
        ) + button('replace', 'upload', 'Upload CSV, Parquet, or JSON file', 'Upload CSV / Parquet / JSON', 'secondary')
      break

    case 'filter': {
      const rules = normalizeFilterRules(c)
      const list = rules.length ? rules : [{ column: cols[0] || '', op: '=', value: '' }]
      body =
        '<div class="cfg-stack"><div class="cfg-row-head">' +
        (list.length > 1
          ? '<label class="inline-lbl"><span>Match</span><select data-cfg="logic" aria-label="Filter logic">' +
            opts(['AND', 'OR'], c.logic || 'AND') +
            '</select></label>'
          : '') +
        button('filter-add', 'plus', 'Add filter condition', 'Add condition', 'secondary sm') +
        '</div>' +
        list
          .map(
            (rule, idx) =>
              '<div class="cfg-item">' +
              '<label><span>Column</span><select data-rule="' +
              idx +
              ':column" aria-label="Filter column ' +
              (idx + 1) +
              '">' +
              opts(cols, rule.column, 'Choose…') +
              '</select></label>' +
              '<label><span>Operator</span><select data-rule="' +
              idx +
              ':op" aria-label="Filter operator ' +
              (idx + 1) +
              '">' +
              opts(opList, rule.op) +
              '</select></label>' +
              (rule.op.startsWith('IS ')
                ? ''
                : '<label class="val-grow"><span>Value' +
                  (rule.op === 'IN' || rule.op === 'NOT IN' ? ' (comma-separated)' : '') +
                  '</span><input type="text" data-rule="' +
                  idx +
                  ':value" aria-label="Filter value ' +
                  (idx + 1) +
                  '" value="' +
                  esc(rule.value ?? '') +
                  '" /></label>') +
              (list.length > 1 ? button('filter-del:' + idx, 'clear', 'Remove condition', '', 'icon-only') : '') +
              '</div>',
          )
          .join('') +
        '</div>'
      break
    }

    case 'join': {
      const pairs = normalizeJoinKeys(c)
      const list = pairs.length ? pairs : [{ left: cols[0] || '', right: other[0] || '' }]
      const isSemiAnti = c.mode === 'SEMI' || c.mode === 'ANTI'
      body =
        '<div class="cfg-stack"><div class="cfg-item">' +
        selectField('Join type', 'mode', opts(joins, c.mode || 'LEFT')) +
        (!isSemiAnti
          ? '<label class="check"><input type="checkbox" data-cfg="dedup" ' +
            (c.dedup ? 'checked' : '') +
            ' />Deduplicate right keys</label>'
          : '') +
        (!isSemiAnti && c.dedup
          ? selectField('Dedup order', 'dedupOrder', opts(other, c.dedupOrder, 'All columns')) +
            selectField('Dir', 'dedupDir', opts(['ASC', 'DESC'], c.dedupDir || 'ASC'))
          : '') +
        button('joinkey-add', 'plus', 'Add composite join key', '+ Key', 'secondary sm') +
        '</div>' +
        list
          .map(
            (pair, idx) =>
              '<div class="cfg-item">' +
              '<label><span>Left key ' +
              (list.length > 1 ? idx + 1 : '') +
              '</span><select data-jkey="' +
              idx +
              ':left" aria-label="Left key ' +
              (idx + 1) +
              '">' +
              opts(cols, pair.left, 'Choose…') +
              '</select></label>' +
              '<label><span>Right key ' +
              (list.length > 1 ? idx + 1 : '') +
              '</span><select data-jkey="' +
              idx +
              ':right" aria-label="Right key ' +
              (idx + 1) +
              '">' +
              opts(other, pair.right, 'Choose…') +
              '</select></label>' +
              (list.length > 1 ? button('joinkey-del:' + idx, 'clear', 'Remove join key', '', 'icon-only') : '') +
              '</div>',
          )
          .join('') +
        '</div>'
      break
    }

    case 'dedup': {
      const selectedKeys = new Set((c.keys || []).filter(Boolean))
      body =
        '<div class="cfg-stack"><div class="cfg-item">' +
        '<div class="chip-field"><span>Deduplicate by keys (none = full row DISTINCT)</span><div class="chip-list">' +
        cols
          .map(
            col =>
              '<button type="button" class="chip ' +
              (selectedKeys.has(col) ? 'on' : '') +
              '" data-act="dedup-key:' +
              esc(col) +
              '">' +
              esc(col) +
              '</button>',
          )
          .join('') +
        '</div></div>' +
        selectField('Keep first by', 'orderBy', opts(cols, c.orderBy, 'ORDER BY ALL')) +
        selectField('Direction', 'orderDir', opts(['ASC', 'DESC'], c.orderDir || 'ASC')) +
        '</div></div>'
      break
    }

    case 'aggregate': {
      const groupSet = new Set(normalizeAggGroups(c))
      const metrics = normalizeAggMetrics(c)
      body =
        '<div class="cfg-stack"><div class="cfg-row-head">' +
        '<div class="chip-field"><span>Group by columns</span><div class="chip-list">' +
        cols
          .map(
            col =>
              '<button type="button" class="chip ' +
              (groupSet.has(col) ? 'on' : '') +
              '" data-act="agg-group:' +
              esc(col) +
              '">' +
              esc(col) +
              '</button>',
          )
          .join('') +
        '</div></div>' +
        button('agg-add', 'plus', 'Add metric', '+ Metric', 'secondary sm') +
        '</div>' +
        metrics
          .map(
            (m, idx) =>
              '<div class="cfg-item">' +
              '<label><span>Function</span><select data-metric="' +
              idx +
              ':fn" aria-label="Aggregate function ' +
              (idx + 1) +
              '">' +
              opts(aggs, m.fn) +
              '</select></label>' +
              '<label><span>Column</span><select data-metric="' +
              idx +
              ':column" aria-label="Metric column ' +
              (idx + 1) +
              '">' +
              opts(['AVG', 'SUM', 'MEDIAN', 'STDDEV'].includes(m.fn) ? nums : cols, m.column, m.fn === 'COUNT' ? '* (all rows)' : 'Choose…') +
              '</select></label>' +
              '<label><span>Output alias</span><input type="text" data-metric="' +
              idx +
              ':alias" aria-label="Metric alias ' +
              (idx + 1) +
              '" value="' +
              esc(m.alias || '') +
              '" /></label>' +
              (metrics.length > 1 ? button('agg-del:' + idx, 'clear', 'Remove metric', '', 'icon-only') : '') +
              '</div>',
          )
          .join('') +
        '</div>'
      break
    }

    case 'select': {
      const colItems =
        c.columns && c.columns.length
          ? c.columns
          : cols.map(col => ({ source: col, alias: col, cast: '', included: !(c.drop || []).includes(col) }))
      body =
        '<div class="cfg-stack"><div class="select-grid">' +
        colItems
          .map(
            (col, idx) =>
              '<div class="select-row">' +
              '<label class="check"><input type="checkbox" data-sel="' +
              idx +
              ':included" ' +
              (col.included !== false ? 'checked' : '') +
              ' /><code>' +
              esc(col.source) +
              '</code></label>' +
              '<input type="text" data-sel="' +
              idx +
              ':alias" aria-label="Rename ' +
              esc(col.source) +
              '" value="' +
              esc(col.alias || col.source) +
              '" placeholder="Alias" />' +
              '<select data-sel="' +
              idx +
              ':cast" aria-label="Cast ' +
              esc(col.source) +
              '">' +
              opts(castTypes, col.cast || '', 'Keep type') +
              '</select>' +
              '</div>',
          )
          .join('') +
        '</div></div>'
      break
    }

    case 'derive':
      body =
        inputField('Column name', 'alias', c.alias) +
        inputField('SQL expression', 'expr', c.expr, 'text', 'placeholder="CASE WHEN amount > 100 THEN \'High\' ELSE \'Std\' END"', 'wide')
      break

    case 'sort': {
      const first = c.sortBy?.[0] || { column: cols[0] || '', dir: 'DESC' }
      body =
        '<label><span>Sort column</span><select data-sort="0:column" aria-label="Sort column">' +
        opts(cols, first.column, 'Natural order') +
        '</select></label>' +
        '<label><span>Direction</span><select data-sort="0:dir" aria-label="Sort direction">' +
        opts(['DESC', 'ASC'], first.dir || 'DESC') +
        '</select></label>' +
        inputField('Limit', 'limit', c.limit ?? 100, 'number', 'min="1" max="50000"') +
        inputField('Offset', 'offset', c.offset ?? 0, 'number', 'min="0" max="50000"')
      break
    }

    case 'union':
      body = selectField('Union mode', 'unionMode', opts(['ALL', 'DISTINCT'], c.unionMode || 'ALL'))
      break

    case 'sql':
      body =
        '<div class="sql-editor-wrap">' +
        '<label class="sql-label"><span>Sandboxed DuckDB SQL (query <code>input</code>' +
        (s.inputs[1] ? ' and <code>right_input</code>' : '') +
        ')</span>' +
        '<textarea data-sql-editor rows="3" spellcheck="false" aria-label="Custom SQL query">' +
        esc(c.query || 'SELECT * FROM input LIMIT 50') +
        '</textarea></label>' +
        '<div class="sql-actions">' +
        button('apply-sql', 'play', 'Run Custom SQL (Ctrl+Enter)', 'Run SQL', 'primary sm') +
        '<small>Read-only SELECT/WITH · external readers & DDL blocked</small></div></div>'
      break

    case 'chart': {
      const p = resolveChart(c, fields)
      body =
        switcher(c) +
        inputField('Title', 'title', c.title || s.label) +
        selectField('X-axis', 'x', opts(cols, p.x)) +
        selectField('Y-axis', 'y', opts(nums, p.y, 'Numeric…')) +
        selectField('Color by', 'color', opts(cols, p.color, 'None')) +
        selectField('Palette', 'palette', opts(['observable10', 'okabe-ito'], p.palette)) +
        selectField('Format', 'format', opts(['auto', 'compact', 'currency', 'percent'], p.format)) +
        selectField('Sort Y', 'order', opts(['DESC', 'ASC'], p.order)) +
        inputField('Top N', 'limit', p.limit, 'number', 'min="1" max="200"') +
        '<label class="check"><input type="checkbox" data-cfg="decal" ' +
        (p.decal ? 'checked' : '') +
        ' />CVD patterns</label>' +
        button('studio:' + s.id, 'expand', 'Open Expanded Chart Studio', 'Expand Studio', 'primary sm') +
        button('save:png', 'download', 'Download chart PNG', 'PNG', 'secondary sm') +
        button('save:svg', 'download', 'Download chart SVG', 'SVG', 'secondary sm')
      break
    }
  }
  return '<div class="config">' + body + '</div>'
}

export function banner(s: Step, r: Result | undefined, results: Results) {
  if (!r) return ''
  if (r.error) {
    return '<div class="banner error" role="alert">' + icon('warning', 18) + '<span>' + esc(r.error) + '</span></div>'
  }
  const chasm = r.alerts.find(a => a.kind === 'chasm')
  const fan = r.alerts.find(a => a.kind === 'fan')
  if (chasm) {
    return (
      '<div class="banner error" role="alert">' +
      icon('warning', 18) +
      '<strong>' +
      esc(chasm.text) +
      (fan ? ' (+' + fan.percent + '% fan-out)' : '') +
      '</strong><span>' +
      esc(chasm.details) +
      '</span><div class="banner-btns">' +
      button('preagg', 'aggregate', 'Pre-Aggregate right branch to eliminate M:N multiplication', 'Pre-Aggregate', 'fix') +
      '</div></div>'
    )
  }
  if (fan) {
    const pairs = normalizeJoinKeys(s.cfg)
    const keyLabel = pairs.map(p => p.right).join(', ') || 'key'
    const leftCount = results[s.inputs[0]]?.count || 0
    return (
      '<div class="banner" role="alert">' +
      icon('warning', 19) +
      '<strong>Join fan-out +' +
      fan.percent +
      '%</strong><span>Duplicate keys in <code>' +
      esc(keyLabel) +
      '</code> expanded rows from ' +
      number(leftCount) +
      ' to ' +
      number(r.count) +
      (r.joinStats ? ' (' + esc(r.joinStats.cardinality) + ', max ' + r.joinStats.maxRightMult + '×).' : '.') +
      '</span><div class="banner-btns">' +
      button('fix', 'flash', 'Deduplicate right keys in place', 'Deduplicate', 'fix') +
      button('preagg', 'aggregate', 'Splice a Pre-Aggregate node on right branch (preserves additive sums)', 'Pre-Aggregate', 'secondary sm') +
      '</div></div>'
    )
  }
  if (r.alerts.length) {
    const top = r.alerts[0]
    return (
      '<div class="banner ' +
      (top.severity === 'error' ? 'error' : '') +
      '" role="alert">' +
      icon('warning', 18) +
      '<strong>' +
      esc(top.text) +
      '</strong><span>' +
      esc(top.details) +
      '</span></div>'
    )
  }
  if (s.kind === 'join' && s.cfg.dedup) {
    return (
      '<div class="banner solved" role="status">' +
      icon('check', 18) +
      '<strong>Right keys deduplicated</strong><span>One row per right key (' +
      esc(r.joinStats?.cardinality || '1:1') +
      '). Confirm this matches your business grain — or Pre-Aggregate for additive tables.</span>' +
      button('fix', 'undo', 'Restore duplicates', 'Restore') +
      '</div>'
    )
  }
  return ''
}

function renderColumnExplorerCard(f: Profile, totalRows: number, activeCol: string) {
  const nullPct = totalRows ? rounded((f.nulls * 100) / totalRows) : 0
  const isFocused = activeCol === f.name
  const statsChips: string[] = []
  if (f.min != null) statsChips.push('<span>min <b>' + esc(f.min) + '</b></span>')
  if (f.median != null) statsChips.push('<span>p50 <b>' + esc(f.median) + '</b></span>')
  if (f.mean != null) statsChips.push('<span>avg <b>' + esc(number(f.mean)) + '</b></span>')
  if (f.max != null) statsChips.push('<span>max <b>' + esc(f.max) + '</b></span>')

  const topList = f.topValues?.length
    ? '<div class="top-vals">' +
      f.topValues
        .slice(0, 4)
        .map(
          tv =>
            '<button type="button" class="top-val-row" data-act="quick-filter:' +
            esc(f.name) +
            ':' +
            esc(tv.value) +
            '" title="Click to create a Filter node for ' +
            esc(f.name + ' = ' + tv.value) +
            '"><span class="tv-lbl">' +
            esc(tv.value) +
            '</span><span class="tv-bar"><i style="width:' +
            Math.max(4, Math.min(100, tv.pct)) +
            '%"></i></span><span class="tv-pct num">' +
            tv.pct +
            '%</span></button>',
        )
        .join('') +
      '</div>'
    : ''

  return (
    '<section class="profile-card ' +
    (isFocused ? 'focused' : '') +
    '">' +
    '<div class="pc-head">' +
    '<button type="button" class="pc-name" data-act="trace-col:' +
    esc(f.name) +
    '" title="Trace column lineage across canvas"><b>' +
    esc(f.name) +
    '</b><small>' +
    esc(f.type) +
    '</small></button>' +
    distribution(f) +
    '</div>' +
    '<div class="pc-meta num">' +
    '<span>' +
    number(f.distinct) +
    ' distinct</span>' +
    '<span class="' +
    (nullPct > 0 ? 'warn-txt' : '') +
    '">' +
    nullPct +
    '% NULL (' +
    number(f.nulls) +
    ')</span>' +
    '</div>' +
    (statsChips.length ? '<div class="pc-stats num">' + statsChips.join('') + '</div>' : '') +
    topList +
    '</section>'
  )
}

export function report(r: Result, activeTraceCol = '') {
  const js = r.joinStats
  const cardCard = js
    ? '<section class="card-diag">' +
      '<div class="cd-head"><strong>Join Cardinality</strong><span class="card-pill ' +
      (js.cardinality === 'M:N' ? 'bad' : js.cardinality === '1:N' ? 'warn' : 'ok') +
      '">' +
      esc(js.cardinality) +
      '</span><span class="num">Fan-out: ' +
      js.fanoutRatio +
      '×</span></div>' +
      '<div class="cd-grid num">' +
      '<div><small>Left matched</small><b>' +
      (js.leftRows ? rounded(((js.leftRows - js.leftUnmatched) * 100) / js.leftRows) : 100) +
      '%</b><span>' +
      number(js.leftUnmatched) +
      ' unmatched · ' +
      number(js.leftNullKeys) +
      ' NULL keys</span></div>' +
      '<div><small>Right matched</small><b>' +
      (js.rightRows ? rounded(((js.rightRows - js.rightUnmatched) * 100) / js.rightRows) : 100) +
      '%</b><span>' +
      number(js.rightUnmatched) +
      ' unmatched · max ' +
      js.maxRightMult +
      '× mult</span></div>' +
      '</div></section>'
    : ''

  const alerts = r.alerts
    .map(
      a =>
        '<section class="detail ' +
        esc(a.severity || 'warn') +
        '"><h4>' +
        icon('warning', 14) +
        esc(a.text) +
        '</h4><p>' +
        esc(a.details) +
        '</p>' +
        (a.suggestion ? '<p class="suggestion">' + icon('info', 13) + esc(a.suggestion) + '</p>' : '') +
        (a.keys?.length
          ? '<h5>Top offending keys</h5><table><thead><tr><th>Key</th><th class="num-cell">Right matches</th><th class="num-cell">Extra rows</th></tr></thead><tbody>' +
            a.keys
              .map(
                k =>
                  '<tr><td><code>' +
                  esc(k.key) +
                  '</code></td><td class="num-cell">' +
                  k.matches +
                  '</td><td class="num-cell">+' +
                  k.extra +
                  '</td></tr>',
              )
              .join('') +
            '</tbody></table>'
          : '') +
        '</section>',
    )
    .join('')

  const dropped = r.droppedColumns?.length
    ? '<section class="detail info"><h4>' +
      icon('info', 14) +
      r.droppedColumns.length +
      ' dropped column(s)</h4><p><code>' +
      r.droppedColumns.map(esc).join('</code>, <code>') +
      '</code></p></section>'
    : ''

  const profiles = r.fields.map(f => renderColumnExplorerCard(f, r.count, activeTraceCol)).join('')
  return (
    '<div class="diagnostics"><div class="diag-left">' +
    cardCard +
    (alerts || '<div class="empty">' + icon('check') + 'No cardinality, chasm, or NULL alerts.</div>') +
    dropped +
    '</div><div class="profiles">' +
    profiles +
    '</div></div>'
  )
}

export function preview(
  r: Result,
  rows: Row[],
  page: number,
  pageSize: number,
  state?: Partial<InspectorState>,
) {
  const search = state?.search || ''
  const sortCol = state?.sortCol || ''
  const sortDir = state?.sortDir || 'ASC'
  const total = state?.pageTotal ?? r.count
  const traceCol = state?.trace?.focusColumn || ''

  const toolbar =
    '<div class="grid-tools">' +
    '<label class="search-box">' +
    icon('search', 14) +
    '<input type="search" data-grid-search placeholder="Search rows…" aria-label="Search preview rows" value="' +
    esc(search) +
    '" /></label>' +
    (sortCol
      ? '<span class="sort-chip">Sorted by <b>' +
        esc(sortCol) +
        '</b> ' +
        esc(sortDir) +
        button('sort-clear', 'close', 'Clear sort', '', 'tiny-x') +
        '</span>'
      : '') +
    '<div class="grid-tools-end">' +
    button('download-csv', 'download', 'Download OWASP-safe CSV', 'CSV', 'secondary sm') +
    button('download-json', 'download', 'Download JSON', 'JSON', 'secondary sm') +
    '</div></div>'

  return (
    toolbar +
    '<div class="table-wrap"><table class="preview-table"><thead><tr><th class="index">#</th>' +
    r.fields
      .map(f => {
        const nullPct = r.count ? rounded((f.nulls * 100) / r.count) : 0
        const sorted = sortCol === f.name
        const isTraced = traceCol === f.name
        const arrow = sorted ? (sortDir === 'ASC' ? ' ↑' : ' ↓') : ''
        return (
          '<th class="' +
          (isNumber(f.type) ? 'is-num ' : '') +
          (isTraced ? 'traced-col' : '') +
          '"><div><button type="button" class="th-sort" data-act="sort-col:' +
          esc(f.name) +
          '" title="Sort by ' +
          esc(f.name) +
          '"><b>' +
          esc(f.name) +
          arrow +
          '</b></button><button type="button" class="th-type" data-act="trace-col:' +
          esc(f.name) +
          '" title="Trace column lineage">' +
          esc(f.type) +
          '</button></div><div class="meta">' +
          distribution(f) +
          '<span class="num">' +
          nullPct +
          '% NULL · ' +
          number(f.distinct) +
          ' unique</span></div></th>'
        )
      })
      .join('') +
    '</tr></thead><tbody>' +
    rows.map((row, i) => renderDataRow(row, r.fields, page * pageSize + i + 1)).join('') +
    '</tbody></table>' +
    (!total ? '<div class="empty">No rows match this step or filter.</div>' : '') +
    '</div>' +
    '<div class="paging num"><span>' +
    number(total ? page * pageSize + 1 : 0) +
    '–' +
    number(Math.min(total, (page + 1) * pageSize)) +
    ' of ' +
    number(total) +
    ' rows' +
    (search ? ' (filtered from ' + number(r.count) + ')' : '') +
    '</span><div>' +
    button('prev', 'left', 'Previous page') +
    '<span>Page ' +
    (page + 1) +
    ' / ' +
    Math.max(1, Math.ceil(total / pageSize)) +
    '</span>' +
    button('next', 'right', 'Next page') +
    '</div></div>'
  )
}

function renderDiffTab(steps: Step[], results: Results, baseline: PipelineSnapshot | null): string {
  if (!baseline) {
    return (
      '<div class="diff-empty">' +
      icon('diff', 22) +
      '<div><strong>No baseline snapshot pinned yet</strong><p>Pin a baseline before editing a join, filter, or dedup step (or click Deduplicate / Pre-Aggregate to auto-capture one) to compare row counts, metrics, and schema changes side by side.</p></div>' +
      button('pin-baseline', 'snapshot', 'Pin current pipeline state as baseline', 'Pin Baseline', 'primary') +
      '</div>'
    )
  }
  const diffs: NodeDiff[] = compareSnapshot(baseline, steps, results)
  const changed = diffs.filter(d => d.changed)
  return (
    '<div class="diff-pane">' +
    '<div class="diff-head"><span>Comparing against <strong>' +
    esc(baseline.label) +
    '</strong> (' +
    changed.length +
    ' step(s) changed)</span><div class="diff-actions">' +
    button('pin-baseline', 'snapshot', 'Update baseline to current state', 'Update Baseline', 'secondary sm') +
    button('clear-baseline', 'clear', 'Clear baseline', 'Clear', 'secondary sm') +
    '</div></div>' +
    (!changed.length
      ? '<div class="empty">' + icon('check') + 'Pipeline matches the pinned baseline identically.</div>'
      : '<div class="diff-grid">' +
        changed
          .map(
            d =>
              '<article class="diff-card">' +
              '<header><strong>' +
              esc(d.label) +
              '</strong><span class="diff-badge num ' +
              (d.rowDelta < 0 ? 'down' : d.rowDelta > 0 ? 'up' : 'flat') +
              '">' +
              number(d.beforeCount) +
              ' → ' +
              number(d.afterCount) +
              ' (' +
              (d.rowDelta > 0 ? '+' : '') +
              d.rowDeltaPct +
              '%)</span></header>' +
              (d.metricShifts.length
                ? '<div class="diff-metrics num">' +
                  d.metricShifts
                    .map(
                      m =>
                        '<div><span>' +
                        esc(m.name) +
                        '</span><b>' +
                        number(m.before) +
                        ' → ' +
                        number(m.after) +
                        ' <em>(' +
                        (m.deltaPct > 0 ? '+' : '') +
                        m.deltaPct +
                        '%)</em></b></div>',
                    )
                    .join('') +
                  '</div>'
                : '') +
              (d.resolvedAlerts.length
                ? '<div class="diff-alerts ok">' + icon('check', 13) + 'Resolved: ' + d.resolvedAlerts.map(esc).join(', ') + '</div>'
                : '') +
              (d.newAlerts.length
                ? '<div class="diff-alerts warn">' + icon('warning', 13) + 'New: ' + d.newAlerts.map(esc).join(', ') + '</div>'
                : '') +
              (d.addedColumns.length || d.removedColumns.length
                ? '<div class="diff-schema">' +
                  (d.addedColumns.length ? '<span class="ok">+ ' + d.addedColumns.map(esc).join(', ') + '</span>' : '') +
                  (d.removedColumns.length ? '<span class="warn">− ' + d.removedColumns.map(esc).join(', ') + '</span>' : '') +
                  '</div>'
                : '') +
              '</article>',
          )
          .join('') +
        '</div>') +
    '</div>'
  )
}

function renderSqlAndPlanTab(
  s: Step,
  steps: Step[],
  tables: Tables,
  results: Results,
  explainText: string,
): string {
  let sql = ''
  try {
    sql = exportFriendlySQL(steps, tables, schemas(results), s.id).sql
  } catch (e) {
    sql = '-- ' + String(e instanceof Error ? e.message : e)
  }

  // Execution Waterfall across pipeline steps
  let ordered: Step[] = []
  try {
    ordered = topological(steps, false)
  } catch {
    ordered = steps
  }
  const maxMs = Math.max(1, ...ordered.map(n => results[n.id]?.durationMs || 0))
  const totalMs = rounded(ordered.reduce((sum, n) => sum + (results[n.id]?.durationMs || 0), 0))
  const waterfall =
    '<div class="waterfall">' +
    '<div class="wf-head"><strong>Execution Waterfall</strong><span class="num">Total: ' +
    totalMs +
    ' ms</span></div>' +
    ordered
      .map(n => {
        const nr = results[n.id]
        const ms = nr?.durationMs || 0
        const pct = nr?.cached ? 4 : Math.max(4, Math.min(100, (ms * 100) / maxMs))
        return (
          '<button type="button" class="wf-row ' +
          (n.id === s.id ? 'active' : '') +
          '" data-act="inspect:' +
          esc(n.id) +
          '">' +
          '<span class="wf-lbl">' +
          esc(selfLabel(n)) +
          '</span>' +
          '<span class="wf-track"><i class="' +
          (nr?.cached ? 'cached' : '') +
          '" style="width:' +
          pct +
          '%"></i></span>' +
          '<span class="wf-ms num">' +
          (nr?.cached ? 'cached' : ms + 'ms') +
          '</span></button>'
        )
      })
      .join('') +
    '</div>'

  return (
    '<div class="sql-plan-split">' +
    '<div class="code-pane">' +
    button('copy-node', 'copy', 'Copy compiled SQL', 'Copy', 'secondary sm') +
    '<pre>' +
    esc(sql) +
    '</pre></div>' +
    '<div class="plan-side">' +
    waterfall +
    '<div class="explain-box"><div class="wf-head"><strong>Query Plan (EXPLAIN)</strong>' +
    button('load-explain', 'flash', 'Inspect physical DuckDB EXPLAIN plan', explainText ? 'Refresh' : 'Load EXPLAIN', 'secondary sm') +
    '</div><pre class="explain-pre">' +
    esc(explainText || 'Click "Load EXPLAIN" to inspect the physical execution plan for this node.') +
    '</pre></div></div></div>'
  )
}

function renderLineageTab(s: Step, steps: Step[], results: Results, trace: ColumnTrace | null): string {
  const r = results[s.id]
  if (!r || !r.fields.length) return '<div class="empty">No output columns available.</div>'
  const edges = buildColumnEdges(steps, results)
  const stepMap = new Map(steps.map(x => [x.id, x]))

  const rowsHtml = r.fields
    .map(f => {
      const incoming = edges.filter(e => e.toNode === s.id && e.toColumn === f.name)
      const outgoing = edges.filter(e => e.fromNode === s.id && e.fromColumn === f.name)
      const evolution = s.kind === 'source' ? 'source' : incoming[0]?.evolution || 'derived'
      const parents = incoming
        .map(e => (stepMap.get(e.fromNode)?.label || e.fromNode) + '.' + e.fromColumn)
        .join(', ')
      const formula = incoming.find(e => e.formula)?.formula || ''
      const active = trace?.focusNode === s.id && trace?.focusColumn === f.name
      return (
        '<tr class="' +
        (active ? 'traced-row' : '') +
        '"><td><code>' +
        esc(f.name) +
        '</code></td><td><small>' +
        esc(f.type) +
        '</small></td><td><span class="cll-pill cll-' +
        esc(evolution) +
        '">' +
        esc(evolution) +
        '</span></td><td>' +
        esc(parents || (s.kind === 'source' ? 'Origin table' : '—')) +
        '</td><td><code>' +
        esc(formula || '—') +
        '</code></td><td class="num-cell">' +
        outgoing.length +
        '</td><td>' +
        button('trace-col:' + f.name, 'lineage', 'Highlight column lineage on canvas', active ? 'Clear trace' : 'Trace', active ? 'primary sm' : 'secondary sm') +
        '</td></tr>'
      )
    })
    .join('')

  return (
    '<div class="lineage-pane"><div class="lineage-head"><span>4-Class Column Evolution for <strong>' +
    esc(selfLabel(s)) +
    '</strong></span>' +
    (trace ? button('clear-trace', 'close', 'Clear column lineage focus', 'Clear focus: ' + trace.focusColumn, 'secondary sm') : '') +
    '</div><div class="table-wrap"><table><thead><tr><th>Column</th><th>Type</th><th>Class</th><th>Upstream Source</th><th>Transform</th><th class="num-cell">Downstream</th><th>Canvas</th></tr></thead><tbody>' +
    rowsHtml +
    '</tbody></table></div></div>'
  )
}

export function drawer(
  s: Step,
  steps: Step[],
  tables: Tables,
  results: Results,
  tab: Tab,
  page: number,
  rows: Row[],
  showConfig: boolean,
  extra?: Partial<InspectorState>,
) {
  const r = results[s.id]
  const tabs: Array<{ id: Tab; icon: string; label: string; badge?: string }> = [
    { id: 'Preview', icon: 'preview', label: 'Preview' },
    {
      id: 'Diagnostics',
      icon: 'warning',
      label: 'Diagnostics',
      badge: r?.alerts.length ? String(r.alerts.length) : undefined,
    },
    { id: 'Diff', icon: 'diff', label: 'Diff', badge: extra?.baseline ? '●' : undefined },
    { id: 'Compiled SQL', icon: 'code', label: 'SQL & Plan' },
    { id: 'Lineage', icon: 'lineage', label: 'Lineage' },
  ]

  let content = ''
  if (!r) content = '<div class="empty">Running pipeline…</div>'
  else if (r.error && tab !== 'Diff') {
    content = '<div class="empty">Check this node’s columns, expression or input ports.</div>'
  } else if (tab === 'Diagnostics') {
    content = report(r, extra?.trace?.focusColumn || '')
  } else if (tab === 'Diff') {
    content = renderDiffTab(steps, results, extra?.baseline ?? null)
  } else if (tab === 'Compiled SQL') {
    content = renderSqlAndPlanTab(s, steps, tables, results, extra?.explainText || '')
  } else if (tab === 'Lineage') {
    content = renderLineageTab(s, steps, results, extra?.trace ?? null)
  } else {
    content = preview(r, rows, page, 20, extra)
  }

  return (
    '<div class="resizer" role="separator" aria-orientation="horizontal" aria-valuemin="180" aria-valuemax="600" aria-valuenow="340" tabindex="0" aria-label="Resize inspector panel"></div>' +
    '<div class="drawer-head">' +
    '<div class="drawer-title">' +
    initials(s) +
    '<b>' +
    esc(selfLabel(s)) +
    '</b></div>' +
    '<div class="tabs" role="tablist" aria-label="Inspector views">' +
    tabs
      .map(
        t =>
          '<button type="button" role="tab" aria-selected="' +
          String(tab === t.id) +
          '" tabindex="' +
          (tab === t.id ? '0' : '-1') +
          '" class="' +
          (tab === t.id ? 'active' : '') +
          '" data-act="tab:' +
          esc(t.id) +
          '">' +
          icon(t.icon, 14) +
          '<span>' +
          esc(t.label) +
          '</span>' +
          (t.badge ? '<em class="tab-badge">' + esc(t.badge) + '</em>' : '') +
          '</button>',
      )
      .join('') +
    '</div>' +
    '<div class="drawer-actions">' +
    button('config', 'settings', 'Configure node', 'Configure', showConfig ? 'active' : '') +
    (s.kind === 'chart'
      ? button('studio:' + s.id, 'expand', 'Open Expanded Chart Studio', 'Studio', 'secondary sm')
      : button('visualize', 'chart', 'Create connected chart', 'Visualize →')) +
    button('close', 'close', 'Close inspector') +
    '</div></div>' +
    banner(s, r, results) +
    (showConfig ? configure(s, results, tables) : '') +
    '<div class="drawer-body" role="tabpanel" aria-label="' +
    esc(tab) +
    '">' +
    content +
    '</div>'
  )
}
