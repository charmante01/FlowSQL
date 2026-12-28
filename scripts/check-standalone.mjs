// Deterministic smoke check of the built inline script with a minimal DOM adapter.
// Verifies packaging, v2.0 controller flows, diagnostics, diffing, lineage, charts, and all export modes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

const html = readFileSync(new URL('../portable/FlowSQL-Preview.html', import.meta.url), 'utf-8')
const script = html.split('<script>')[1].split('</script>')[0]
const store = new Map()
const events = {}
function get(name) {
  if (!store.has(name)) {
    store.set(name, {
      clientWidth: 1344,
      clientHeight: name === '.stage' ? 388 : 756,
      style: {},
      dataset: {},
      hidden: false,
      innerHTML: '',
      textContent: '',
      querySelector: get,
      querySelectorAll: () => [],
      classList: { toggle() {}, add() {}, remove() {} },
      setAttribute() {},
      getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, bottom: 12 }),
      addEventListener: (type, fn) => {
        events[name + ' ' + type] = fn
      },
    })
  }
  return store.get(name)
}
const doc = { querySelector: get, getElementById: get, documentElement: { dataset: {} } }
const win = { setTimeout, addEventListener() {} }
runInNewContext(script, {
  document: doc,
  window: win,
  setTimeout,
  clearTimeout,
  AbortController,
  innerWidth: 1344,
  innerHeight: 756,
  TextDecoder,
  TextEncoder,
  console,
  performance,
})
await sleep(90)
assert.match(get('root').innerHTML, /Flow.*SQL/)
assert.match(get('#cards').innerHTML, /128,000/)
assert.match(get('#lines').innerHTML, /\+28% fan-out/)
assert.match(get('.drawer').innerHTML, /promo_code/)

function click(action) {
  const t = {
    dataset: { act: action },
    closest: s => (s === '[data-act]' ? t : null),
    getBoundingClientRect: () => ({ left: 0, bottom: 0 }),
  }
  events['.app click']({ target: t, clientX: 100, clientY: 100 })
}

// Fix fan-out (auto-captures Before Deduplicate baseline!)
click('fix')
await sleep(160)
assert.match(get('#cards').innerHTML, /100,000/)
assert.ok(!get('#lines').innerHTML.includes('28% fan-out'))

// Diagnostics tab shows Join Cardinality + clean status
click('tab:Diagnostics')
assert.match(get('.drawer').innerHTML, /Join Cardinality/)
assert.match(get('.drawer').innerHTML, /No cardinality/)

// Diff tab shows Before/After delta (1,280 -> 1,000 and 128,000 -> 100,000)
click('tab:Diff')
assert.match(get('.drawer').innerHTML, /1,280/)
assert.match(get('.drawer').innerHTML, /1,000/)

// Lineage tab shows 4-class Column Evolution
click('tab:Lineage')
assert.match(get('.drawer').innerHTML, /4-Class Column Evolution/)

// Undo restores fan-out
click('undo')
await sleep(90)
assert.match(get('#cards').innerHTML, /128,000/)

// Pagination
click('tab:Preview')
click('next')
await sleep(30)
assert.match(get('.drawer').innerHTML, /Page 2 \/ 64/)

// Chart creation & plot switching
click('visualize')
await sleep(70)
assert.match(get('#cards').innerHTML, /New chart/)
click('plot:donut')
await sleep(140)
assert.match(get('.drawer').innerHTML, /class="on" data-act="plot:donut"/)

// Export modal: Friendly SQL, dbt Project (data_tests), Python (Polars), Markdown Audit, Pipeline JSON
click('export')
await sleep(20)
assert.match(get('#modal').innerHTML, /WITH &quot;orders&quot; AS/)
click('dbt')
await sleep(20)
assert.match(get('#modal').innerHTML, /dbt_project\.yml/)
click('python')
await sleep(20)
assert.match(get('#modal').innerHTML, /import duckdb/)
assert.match(get('#modal').innerHTML, /import polars as pl/)
click('markdown')
await sleep(20)
assert.match(get('#modal').innerHTML, /FlowSQL Data Quality Audit/)
click('json')
await sleep(20)
assert.match(get('#modal').innerHTML, /schemaVersion/)

console.log('Inline script smoke OK (v2.0): initial view, dedup, cardinality, diff, lineage, undo, pagination, chart modes, and SQL/dbt/Polars/Markdown/JSON exports.')
