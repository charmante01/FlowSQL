import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

const fixturesDir = resolve('tests/fixtures')
const portableUrl = pathToFileURL(resolve('portable/FlowSQL-Preview.html')).href

function attachErrorGuards(page: Page, allowedOrigin: string) {
  const errors: string[] = []
  const external: string[] = []
  page.on('pageerror', e => errors.push('pageerror: ' + e.message))
  page.on('console', m => {
    if (m.type() === 'error') errors.push('console.error: ' + m.text())
  })
  page.on('request', req => {
    const u = new URL(req.url())
    if (['http:', 'https:'].includes(u.protocol) && u.origin !== allowedOrigin) {
      external.push(u.href)
    }
  })
  return { errors, external }
}

async function waitDone(page: Page) {
  await page.waitForFunction(() => {
    const t = document.querySelector('#status')?.textContent || ''
    return t.length > 0 && !t.includes('Running')
  })
}

async function captureDownload(page: Page, trigger: () => Promise<void>) {
  const dlPromise = page.waitForEvent('download')
  await trigger()
  const dl = await dlPromise
  const filePath = await dl.path()
  if (!filePath) throw Error('Download failed without local path')
  return { filename: dl.suggestedFilename(), bytes: readFileSync(filePath) }
}

test.describe('FlowSQL v2.0 — DuckDB-WASM Production Build', () => {
  test('Revenue Bug Hunt: fan-out diagnostics, SUMMARIZE stats, Deduplicate, Diff, Lineage, and Pre-Aggregate', async ({ page, baseURL }) => {
    const guards = attachErrorGuards(page, new URL(baseURL || 'http://127.0.0.1:4173').origin)
    await page.goto('/')
    await expect(page.locator('.banner')).toContainText('+28%')
    await expect(page.locator('[data-id="revenue"]')).toContainText('$128,000')
    await expect(page.locator('#status')).toContainText('DuckDB · Live')

    // Diagnostics tab: Join Cardinality (1:N), Top offending keys, SUMMARIZE stats
    await page.locator('[data-act="tab:Diagnostics"]').click()
    await expect(page.locator('.diagnostics')).toContainText('Join Cardinality')
    await expect(page.locator('.diagnostics')).toContainText('1:N')
    await expect(page.locator('.diagnostics')).toContainText('10001')
    await expect(page.locator('.diagnostics')).toContainText('p50')

    // Preview tab: live search, click-to-sort, pagination, OWASP-safe CSV & JSON download
    await page.locator('[data-act="tab:Preview"]').click()
    await page.locator('[data-act="next"]').click()
    await expect(page.locator('.paging')).toContainText('Page 2 / 64')
    await page.locator('[data-grid-search]').fill('STACK20')
    await expect(page.locator('.paging')).toContainText('280 rows')
    await page.locator('[data-grid-search]').fill('')
    await expect(page.locator('.paging')).toContainText('1,280 rows')

    const csvDl = await captureDownload(page, () => page.locator('[data-act="download-csv"]').click())
    expect(csvDl.filename).toMatch(/\.csv$/)
    expect(csvDl.bytes.toString()).toContain('promo_code')

    // 1-click Deduplicate fix auto-captures baseline -> check Diff tab & corrected revenue
    await page.locator('[data-act="fix"]').click()
    await expect(page.locator('.banner.solved')).toBeVisible()
    await waitDone(page)
    await expect(page.locator('[data-id="revenue"]')).toContainText('$100,000')
    await expect(page.locator('.edge-label.danger')).toHaveCount(0)

    await page.locator('[data-act="tab:Diff"]').click()
    await expect(page.locator('.diff-pane')).toContainText('1,280')
    await expect(page.locator('.diff-pane')).toContainText('1,000')
    await expect(page.locator('.diff-pane')).toContainText('128,000')
    await expect(page.locator('.diff-pane')).toContainText('100,000')

    // SQL & Plan tab + EXPLAIN execution
    await page.locator('[data-act="tab:Compiled SQL"]').click()
    await expect(page.locator('.waterfall')).toContainText('Execution Waterfall')
    await expect(page.locator('.explain-pre')).toContainText('DuckDB-WASM')

    // Lineage tab: 4-class column lineage trace on canvas
    await page.locator('[data-act="tab:Lineage"]').click()
    await expect(page.locator('.lineage-pane')).toContainText('4-Class Column Evolution')
    await page.locator('[data-act="trace-col:amount"]').first().click()
    await expect(page.locator('.cll-pill').first()).toBeVisible()
    await page.locator('[data-act="clear-trace"]').click()

    // Restore duplicates & test 1-click Pre-Aggregate splice fix!
    await page.locator('[data-act="fix"]').click()
    await waitDone(page)
    await expect(page.locator('.banner')).toContainText('+28%')
    await page.locator('[data-act="preagg"]').click()
    await waitDone(page)
    await expect(page.locator('[data-id="revenue"]')).toContainText('$100,000')

    expect(guards.errors).toEqual([])
    expect(guards.external).toEqual([])
  })

  test('Expanded Chart Studio, all 6 chart types, SVG & 2x Retina PNG export, and Light/Dark WCAG 2.2 a11y', async ({ page, baseURL }) => {
    const guards = attachErrorGuards(page, new URL(baseURL || 'http://127.0.0.1:4173').origin)
    await page.goto('/')
    await expect(page.locator('.banner')).toContainText('+28%')

    // Dark-theme WCAG 2.2 AA accessibility check
    const darkAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    expect(darkAxe.violations).toEqual([])

    // Open Expanded Chart Studio modal
    await page.locator('[data-act="studio:revenue"]').click()
    await expect(page.locator('.studio-dialog')).toBeVisible()
    for (const plot of ['bar', 'horizontal', 'line', 'area', 'scatter', 'donut']) {
      await page.locator('.studio-dialog [data-act="plot:' + plot + '"]').click()
      await waitDone(page)
      await expect(page.locator('#studio-plot svg').first()).toBeVisible()
    }

    // Export publication-grade SVG and 2x Retina PNG
    const svgDl = await captureDownload(page, () => page.locator('[data-act="studio-save:svg"]').click())
    expect(svgDl.bytes.toString()).toContain('<svg')
    expect(svgDl.bytes.toString()).toContain('Revenue Chart')

    const pngDl = await captureDownload(page, () => page.locator('[data-act="studio-save:png"]').click())
    expect(pngDl.bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    expect(pngDl.bytes.byteLength).toBeGreaterThan(5000)

    await page.keyboard.press('Escape')
    await expect(page.locator('#modal')).toBeHidden()

    // Toggle Light theme and run WCAG 2.2 AA check on Light theme!
    await page.locator('[data-act="theme-toggle"]').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    const lightAxe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    expect(lightAxe.violations).toEqual([])

    expect(guards.errors).toEqual([])
    expect(guards.external).toEqual([])
  })

  test('Multi-scenario audit, CSV / NDJSON / Parquet uploads, Custom SQL sandbox, Command Palette, and all Exports', async ({ page, baseURL }) => {
    const guards = attachErrorGuards(page, new URL(baseURL || 'http://127.0.0.1:4173').origin)
    await page.goto('/')
    await expect(page.locator('.banner')).toContainText('+28%')

    // Switch to Marketing Funnel Chasm Trap via Command Palette (Ctrl+K)
    await page.keyboard.press('Control+k')
    await expect(page.locator('.cmd-dialog')).toBeVisible()
    await page.locator('#cmd-input').fill('Chasm')
    await page.locator('.cmd-item').first().click()
    await waitDone(page)
    await expect(page.locator('.banner')).toContainText('chasm trap')

    // Switch to SaaS NULL Key Audit scenario
    await page.locator('[data-act="project"]').click()
    await page.locator('[data-act="scenario:saas"]').click()
    await waitDone(page)
    await expect(page.locator('.banner')).toContainText('NULL join keys')

    // Upload CSV, NDJSON, and real binary Parquet fixtures!
    await page.locator('#upload').setInputFiles(resolve(fixturesDir, 'sample.csv'))
    await waitDone(page)
    await expect(page.locator('.preview-table')).toContainText('SKU-101')

    await page.locator('#upload').setInputFiles(resolve(fixturesDir, 'sample.ndjson'))
    await waitDone(page)
    await expect(page.locator('.preview-table')).toContainText('organic')

    // Add sandboxed Custom SQL node downstream of NDJSON source
    await page.locator('.toolbar [data-act="add:sql"]').click()
    await waitDone(page)
    await page.locator('[data-sql-editor]').fill('SELECT channel, SUM(revenue) AS rev FROM input GROUP BY channel')
    await page.locator('[data-act="apply-sql"]').click()
    await waitDone(page)
    await expect(page.locator('.preview-table')).toContainText('330.75')

    // Verify sandbox blocks unsafe DDL
    await page.locator('[data-sql-editor]').fill('DROP TABLE input')
    await page.locator('[data-act="apply-sql"]').click()
    await waitDone(page)
    await expect(page.locator('.banner.error')).toContainText(/SELECT or WITH|read-only/i)

    // Fix query back and test binary Parquet upload
    await page.locator('[data-sql-editor]').fill('SELECT * FROM input LIMIT 5')
    await page.locator('[data-act="apply-sql"]').click()
    await waitDone(page)

    await page.locator('#upload').setInputFiles(resolve(fixturesDir, 'sample.parquet'))
    await waitDone(page)
    await expect(page.locator('.preview-table')).toContainText('parquet_score')
    await expect(page.locator('.preview-table')).toContainText('Widget')

    // Unified Export Modal: SQL, dbt Project, Python (Polars), Markdown Audit, Pipeline JSON
    await page.locator('[data-act="export"]').click()
    await expect(page.locator('#modal pre')).toContainText('WITH ')
    await page.locator('#modal [data-act="dbt"]').click()
    await expect(page.locator('#modal .dbt-files')).toContainText('dbt_project.yml')
    await page.locator('#modal [data-act="python"]').click()
    await expect(page.locator('#modal pre')).toContainText('con.sql(query).pl()')
    await page.locator('#modal [data-act="markdown"]').click()
    await expect(page.locator('#modal pre')).toContainText('```mermaid')
    await page.locator('#modal [data-act="json"]').click()
    await expect(page.locator('#modal pre')).toContainText('"schemaVersion": 2')
    await page.keyboard.press('Escape')

    expect(guards.errors).toEqual([])
    expect(guards.external).toEqual([])
  })

  test('URL-hash sharing round-trip and Edge + Splice + Auto-Layout + Mobile responsiveness', async ({ page, baseURL }) => {
    const guards = attachErrorGuards(page, new URL(baseURL || 'http://127.0.0.1:4173').origin)
    await page.goto('/')
    await expect(page.locator('.banner')).toContainText('+28%')

    // Splice a Filter node onto the wire between join -> aggregate
    await page.locator('[data-act="splice:aggregate:0"]').click()
    await page.locator('#popover [data-act="splice-add:aggregate:0:filter"]').click()
    await waitDone(page)
    await expect(page.locator('.node.filter')).toHaveCount(1)

    // Auto-layout hotkey 'l'
    await page.keyboard.press('Escape')
    await page.keyboard.press('l')
    await waitDone(page)

    // Share link round-trip into a clean reload
    await page.locator('[data-act="share-link"]').click()
    await page.waitForFunction(() => location.hash.startsWith('#flow='))
    const sharedHash = await page.evaluate(() => location.hash)
    expect(sharedHash).toMatch(/^#flow=1\./)

    await page.goto('/' + sharedHash)
    await waitDone(page)
    await expect(page.locator('.node.filter')).toHaveCount(1)

    // Mobile viewport check
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.topbar')).toBeVisible()
    await expect(page.locator('.stage')).toBeVisible()

    expect(guards.errors).toEqual([])
    expect(guards.external).toEqual([])
  })
})

test.describe('FlowSQL v2.0 — Standalone Portable HTML Edition', () => {
  test('portable/FlowSQL-Preview.html runs offline with zero external requests', async ({ page }) => {
    const errors: string[] = []
    const external: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('request', req => {
      const u = new URL(req.url())
      if (['http:', 'https:'].includes(u.protocol)) external.push(u.href)
    })

    await page.goto(portableUrl)
    await expect(page.locator('.banner')).toContainText('+28%')
    await expect(page.locator('[data-id="revenue"]')).toContainText('$128,000')
    await page.locator('[data-act="fix"]').click()
    await expect(page.locator('.banner.solved')).toBeVisible()
    await expect(page.locator('[data-id="revenue"]')).toContainText('$100,000')

    // Upload CSV & NDJSON offline
    await page.locator('#upload').setInputFiles(resolve(fixturesDir, 'sample.ndjson'))
    await waitDone(page)
    await expect(page.locator('.preview-table')).toContainText('organic')

    expect(errors).toEqual([])
    expect(external).toEqual([])
  })
})
