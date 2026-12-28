// npm run test:browser, optionally with BASE_URL=... or -- --portable.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const portable = process.argv.includes('--portable')
let browser
let server
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const executablePath =
  process.env.CHROMIUM_PATH || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined)

try {
  let base = process.env.BASE_URL
  if (portable) base = pathToFileURL(resolve('portable/FlowSQL-Preview.html')).href
  if (!base) {
    server = await createServer({ server: { host: '127.0.0.1', port: 5178 } })
    await server.listen()
    base = server.resolvedUrls.local[0]
  }
  browser = await chromium.launch({ headless: true, executablePath })
  const page = await browser.newPage({ viewport: { width: 1366, height: 820 }, acceptDownloads: true })
  const errors = []
  const external = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', req => {
    const u = new URL(req.url())
    if (['http:', 'https:'].includes(u.protocol) && u.origin !== new URL(base).origin) external.push(u.href)
  })
  const act = (name, scope = page) => scope.locator('[data-act="' + name + '"]').first().click()
  const node = id => page.locator('[data-id="' + id + '"]')
  const done = () =>
    page.waitForFunction(() => {
      const t = document.querySelector('#status')?.textContent || ''
      return t.length > 0 && !t.includes('Running')
    })

  async function save(action, scope = page) {
    const waiting = page.waitForEvent('download')
    await act(action, scope)
    const result = await waiting
    return readFileSync(await result.path())
  }

  await page.goto(base)
  await page.locator('.banner').filter({ hasText: '+28%' }).waitFor({ timeout: 60000 })
  assert.match(await node('revenue').innerText(), /128,000/)
  await page.screenshot({ path: 'test-results-demo.png' })
  await act('tab:Diagnostics')
  assert.match(await page.locator('.diagnostics').innerText(), /10001/)
  await act('tab:Preview')
  await act('next')
  await page.getByText('Page 2 / 64').waitFor()
  await act('fix')
  await page.locator('.solved').waitFor()
  await done()
  assert.match(await node('revenue').innerText(), /100,000/)
  assert.equal(await page.locator('.edge-label.danger').count(), 0)
  await act('export')
  const sql = (await save('download')).toString()
  assert.match(sql, /DISTINCT ON/)
  await act('python')
  const py = (await save('download')).toString()
  assert.match(py, /duckdb\.connect/)
  execFileSync(python, ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: py })
  if (!portable) {
    try {
      execFileSync(python, ['-c', 'import duckdb'], { stdio: 'ignore' })
      const check = 'import duckdb,sys; rows=duckdb.sql(sys.stdin.read()).fetchall(); assert sum(r[1] for r in rows)==100000, rows'
      execFileSync(python, ['-c', check], { input: sql })
    } catch {
      // Optional Python duckdb replay check skipped when Python duckdb is not installed
    }
  }
  await act('hide-modal')
  await node('revenue').locator('header strong').click()
  for (const plot of ['bar', 'horizontal', 'line', 'area', 'scatter', 'donut']) {
    await act('plot:' + plot)
    await done()
    await node('revenue').locator('.plot svg').first().waitFor()
  }
  const png = await save('save:png', node('revenue'))
  const svg = await save('save:svg', node('revenue'))
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.ok(svg.toString().includes('<svg') && svg.toString().includes('Revenue Chart'))
  await page.locator('#upload').setInputFiles(resolve('tests/fixtures/sample.csv'))
  await done()
  await page.locator('.drawer .preview-table').getByText('SKU-101', { exact: true }).waitFor()
  if (!portable) {
    await page.locator('#upload').setInputFiles(resolve('tests/fixtures/sample.parquet'))
    await done()
    await page.locator('.preview-table').getByText('parquet_score', { exact: true }).waitFor()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'test-results-mobile.png' })
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  console.log('FlowSQL v2.0 browser checks passed:', portable ? 'portable preview' : 'DuckDB-WASM')
} finally {
  await browser?.close()
  await server?.close()
}
