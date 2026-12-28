/** Shared icons, XSS-safe HTML helpers, CVD-safe chart palettes, Intl formatters, and chart export utilities. */
import type { ChartPalette, Column, Config, NumberFormat, Plot, Profile, Row, Step } from './core.ts'
import { isNumber, isValidKind, plots, resolveChart } from './core.ts'

export type ThemeMode = 'dark' | 'light'
export type CanvasLens = 'health' | 'delta' | 'timing' | 'lineage'

const paths: Record<string, string> = {
  source: 'M3 5c0-4 18-4 18 0s-18 4-18 0v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0',
  filter: 'M3 4h18l-7 9v6l-4 2v-8z',
  join: 'M15 12a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0m7 0a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0',
  dedup: 'M4 7h12M4 12h9M4 17h6m8-5 3 3-3 3m-4-3h7',
  aggregate: 'M19 7V4H5l8 8-8 8h14v-3',
  select: 'M4 5h16M4 10h10M4 15h14M4 20h8M17 10l2 2 4-4',
  derive: 'M4 19l9-9m-7 1 7 7m-4 2 4-15c1-3 4-3 6-1',
  sort: 'M4 6h11M4 12h7M4 18h4m11-11v12m0 0-3-3m3 3 3-3',
  union: 'M5 4v9a7 7 0 0 0 14 0V4M9 4v6M15 4v6',
  sql: 'M8 9l-4 3 4 3m8-6 4 3-4 3m-5 2 2-10',
  chart: 'M3 3v18h18M8 16V9m5 7V5m5 11v-4',
  play: 'M6 4v16l13-8Z',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5',
  reset: 'M4 5v6h6M4 11A8 8 0 1 1 6 18',
  upload: 'M12 16V3m-6 6 6-6 6 6M4 15v5h16v-5',
  down: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12m0-12L6 18',
  check: 'M4 13l5 5L20 6',
  warning: 'M12 3 2 21h20L12 3Zm0 6v5m0 3v.2',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  code: 'm7 7-5 5 5 5m10-10 5 5-5 5m-3-13-4 16',
  preview: 'M3 4h18v16H3zM3 9h18M9 9v11m6-11v11',
  copy: 'M8 8h12v13H8zM4 16V3h12',
  download: 'M12 3v12m-6-6 6 6 6-6M4 17v4h16v-4',
  dots: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
  clear: 'M3 6h18M9 6V3h6v3m3 0-1 15H7L6 6m4 5v6m4-6v6',
  edit: 'm4 16 13-13 4 4-13 13-5 1zM14 6l4 4',
  bar: 'M4 20V9h3v11zm7 0V3h3v17zm7 0V13h3v7z',
  horizontal: 'M4 4h12v3H4zm0 7h17v3H4zm0 7h8v3H4z',
  line: 'M3 18l6-8 5 4 7-10',
  area: 'M3 20V12l5-6 6 8 7-9v15z',
  scatter: 'M3 3v18h18M8 15h.5M12 8h.5M16 13h.5M20 5h.5',
  donut: 'M12 3a9 9 0 1 0 9 9h-5a4 4 0 1 1-4-4V3Zm3 0v6h6a9 9 0 0 0-6-6Z',
  info: 'M12 10v7m0-11v.5M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  move: 'M3 12h18m-9-9v18M3 12l3-3m-3 3 3 3m15-3-3-3m3 3-3 3M12 3 9 6m3-3 3 3m-3 15-3-3m3 3 3-3',
  menu: 'M3 6h18M3 12h18M3 18h18',
  folder: 'M3 5h7l2 3h9v12H3z',
  undo: 'm9 5-6 6 6 6m-6-6h11q7 0 7 8',
  redo: 'm15 5 6 6-6 6m6-6H10q-7 0-7 8',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  flash: 'M14 2 4 14h7l-1 8 10-13h-7z',
  settings: 'M3 7h5m4 0h9M8 5h4v4H8zm-5 12h9m4 0h5m-9-2h4v4h-4z',
  shield: 'M12 3 4 6v6q0 6 8 10 8-4 8-10V6zM8 12l3 3 5-6',
  link: 'M9 15l6-6m-5-1 3-3a4 4 0 0 1 6 6l-3 3m-6-4-5 5a4 4 0 0 0 6 6l3-3',
  sun: 'M12 3v2m0 14v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M3 12h2m14 0h2M4.9 19.1l1.4-1.4m11.4-11.4 1.4-1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  moon: 'M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z',
  layout: 'M3 5h6v6H3zm12 0h6v5h-6zm0 9h6v5h-6zM9 8h3v8h3M12 8h3',
  map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2V6zm6-2v14m6-12v14',
  search: 'M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm10 2-4.35-4.35',
  share: 'M18 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 12a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm12 7a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8-4m-6.8 6 6.8 4',
  diff: 'M12 4v16M4 12h5M15 8h5M15 16h5M17.5 13.5v5',
  lineage: 'M4 6h5v4H4zm11 0h5v4h-5zm0 8h5v4h-5zM9 8h6m-3 0v8h3',
  expand: 'M15 3h6v6m-6 0 6-6M9 21H3v-6m6 0-6 6',
  keyboard: 'M3 6h18v12H3zM7 10h.1M11 10h.1M15 10h.1M17 10h.1M7 14h10',
  timer: 'M12 8v5l3 2M9 2h6M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
  duplicate: 'M9 9h11v11H9zM4 15V4h11',
  snapshot: 'M4 7h4l2-2h4l2 2h4v12H4zm8 9a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
}

/** Verified CVD-safe categorical palettes (Observable10 default + Okabe-Ito CUD). */
export const PALETTES: Record<ChartPalette, string[]> = {
  observable10: ['#4269d0', '#efb118', '#ff725c', '#6cc5b0', '#3ca951', '#ff8ab7', '#a463f2', '#97bbf5', '#9c6b4e', '#9498a0'],
  'okabe-ito': ['#E69F00', '#56B4E9', '#009E73', '#2B8FD6', '#D55E00', '#CC79A7', '#D9A700', '#999999'],
}
export const colors = PALETTES.observable10

export function paletteColors(palette: ChartPalette = 'observable10'): string[] {
  return PALETTES[palette] || PALETTES.observable10
}

export function getChartTheme(theme: ThemeMode = 'dark') {
  if (theme === 'light') {
    return {
      bg: '#ffffff',
      surface: '#f8fafc',
      text: '#0f172a',
      axis: '#475569',
      grid: '#e2e8f0',
      tooltipBg: '#0f172a',
      tooltipBorder: '#334155',
      tooltipText: '#f8fafc',
    }
  }
  return {
    bg: '#121720',
    surface: '#0f141e',
    text: '#eef2ff',
    axis: '#98a6bd',
    grid: '#263042',
    tooltipBg: '#0c111b',
    tooltipBorder: '#3b465c',
    tooltipText: '#f1f5ff',
  }
}

export const esc = (value: unknown) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

export const safeCoord = (n: number) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : 0)

export const icon = (key: string, size = 16) =>
  '<svg aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
  (key === 'dots' ? 3.4 : 1.75) +
  '" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  (paths[key] || paths.info) +
  '"/></svg>'

export const button = (action: string, key: string, title: string, text = '', cls = '', attrs = '') =>
  '<button type="button" class="' +
  esc(cls) +
  '" data-act="' +
  esc(action) +
  '" title="' +
  esc(title) +
  '"' +
  (!text ? ' aria-label="' + esc(title) + '"' : '') +
  (attrs ? ' ' + attrs : '') +
  '>' +
  (key ? icon(key) : '') +
  (text ? '<span>' + esc(text) + '</span>' : '') +
  '</button>'

export const opts = (items: string[], selected?: string, blank?: string) =>
  (blank != null ? '<option value="">' + esc(blank) + '</option>' : '') +
  items.map(i => '<option value="' + esc(i) + '" ' + (i === selected ? 'selected' : '') + '>' + esc(i) + '</option>').join('')

const fmtCache = new Map<string, Intl.NumberFormat>()
function getFormatter(key: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  let f = fmtCache.get(key)
  if (!f) {
    f = new Intl.NumberFormat('en-US', options)
    fmtCache.set(key, f)
  }
  return f
}

export const number = (x: number) => getFormatter('num', { maximumFractionDigits: 2 }).format(x)

export function tiny(value: number) {
  if (!Number.isFinite(value)) return '0'
  return Math.abs(value) >= 1_000_000
    ? +(value / 1e6).toFixed(1) + 'M'
    : Math.abs(value) >= 1_000
      ? +(value / 1e3).toFixed(1) + 'k'
      : number(value)
}

export function formatMetric(
  value: number,
  format: NumberFormat = 'auto',
  currency: 'USD' | 'EUR' = 'USD',
  compact = false,
): string {
  if (!Number.isFinite(value)) return '—'
  if (format === 'currency') {
    const sym = currency === 'EUR' ? '€' : '$'
    if (compact) {
      const sign = value < 0 ? '-' : ''
      const abs = Math.abs(value)
      if (abs >= 1_000_000) return sign + sym + +(abs / 1e6).toFixed(1) + 'M'
      if (abs >= 1_000) return sign + sym + +(abs / 1e3).toFixed(1) + 'k'
      return sign + sym + Math.round(abs)
    }
    return getFormatter('cur_' + currency, {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(value)
  }
  if (format === 'percent') {
    const ratio = Math.abs(value) > 1.5 ? value / 100 : value
    return getFormatter('pct', { style: 'percent', maximumFractionDigits: 1 }).format(ratio)
  }
  if (format === 'compact' || compact) {
    return tiny(value)
  }
  return number(value)
}

export const titles: Record<Plot, string> = {
  bar: 'Bar',
  horizontal: 'Horizontal bar',
  line: 'Line',
  area: 'Area',
  scatter: 'Scatter',
  donut: 'Pie / Donut',
}

export function switcher(c: Config) {
  const activePlot = c.plot || 'bar'
  return (
    '<div class="switcher" role="group" aria-label="Chart types">' +
    plots
      .map(p =>
        button(
          'plot:' + p,
          p,
          titles[p],
          '',
          p === activePlot ? 'on' : '',
          'aria-pressed="' + String(p === activePlot) + '"',
        ),
      )
      .join('') +
    '</div>'
  )
}

export const toolKey = (s: Step) => (isValidKind(s.kind) ? s.kind : 'source')
export const initials = (s: Step) => {
  const k = toolKey(s)
  return '<span class="mark ' + k + '">' + icon(k, 17) + '</span>'
}

export function distribution(f: Profile) {
  const top = Math.max(1, ...f.bins)
  return (
    '<div class="hist" role="img" aria-label="Distribution of up to 512 rows" title="Up to 512 rows · ' +
    (isNumber(f.type) ? 'equal-width bins' : 'most frequent values') +
    '">' +
    f.bins.map(n => '<i style="height:' + Math.max(2, Math.round((20 * n) / top)) + 'px"></i>').join('') +
    '</div>'
  )
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export function renderDataRow(row: Row, fields: Column[], index: number) {
  return (
    '<tr><td class="index num">' +
    index +
    '</td>' +
    fields
      .map(f => {
        const v = row[f.name]
        const numeric = isNumber(f.type)
        const value =
          v == null
            ? '<span class="null-pill">NULL</span>'
            : esc(typeof v === 'number' && !Number.isInteger(v) ? +v.toFixed(6) : v)
        return '<td class="' + (numeric ? 'num-cell' : '') + '" title="' + esc(v == null ? 'NULL' : v) + '">' + value + '</td>'
      })
      .join('') +
    '</tr>'
  )
}

export type ChartHost = (
  el: HTMLElement,
  rows: Row[],
  fields: Column[],
  cfg: Config,
  theme?: ThemeMode,
  mode?: 'card' | 'studio',
) => () => void

export type ChartExporter = (
  el: HTMLElement | null,
  rows: Row[],
  fields: Column[],
  cfg: Config,
  format: 'svg' | 'png',
  title: string,
  bgTheme?: ThemeMode | 'transparent',
) => Promise<void>

export function derivePlot(rows: Row[], fields: Column[], cfg: Config) {
  const p = resolveChart(cfg, fields)
  const values = rows.filter(r => r[p.y] != null && Number.isFinite(+r[p.y]!))
  const groups = [...new Set(values.map(r => (p.color ? String(r[p.color] ?? 'NULL') : 'All')))]
  const points = values.map(r => ({
    label: String(r[p.x] ?? 'NULL'),
    value: Number(r[p.y]),
    group: p.color ? String(r[p.color] ?? 'NULL') : 'All',
  }))
  return { p, points, groups }
}

/** Portable DOM-SVG export fallback (used by Portable edition; DuckDB edition uses headless ECharts SSR/Canvas export). */
export async function exportChart(
  el: HTMLElement,
  format: string,
  title: string,
  bgTheme: ThemeMode | 'transparent' = 'dark',
) {
  const original = el.querySelector('svg')
  if (!original) throw Error('Choose numeric data before exporting.')
  const svg = original.cloneNode(true) as SVGSVGElement
  const rect = original.viewBox.baseVal
  const width = rect.width || el.clientWidth || 340
  const height = rect.height || el.clientHeight || 200
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  svg.setAttribute('viewBox', '0 -34 ' + width + ' ' + (height + 34))
  svg.setAttribute('width', String(width * 2))
  svg.setAttribute('height', String((height + 34) * 2))
  if (bgTheme !== 'transparent') {
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    bg.setAttribute('x', '0')
    bg.setAttribute('y', '-34')
    bg.setAttribute('width', String(width))
    bg.setAttribute('height', String(height + 34))
    bg.setAttribute('fill', bgTheme === 'light' ? '#ffffff' : '#121720')
    svg.prepend(bg)
  }
  const heading = document.createElementNS('http://www.w3.org/2000/svg', 'text')
  heading.setAttribute('x', '12')
  heading.setAttribute('y', '-11')
  heading.setAttribute('fill', bgTheme === 'light' ? '#0f172a' : '#f3f4ff')
  heading.setAttribute('font-size', '13')
  heading.setAttribute('font-weight', '600')
  heading.setAttribute('font-family', 'Inter, Arial, sans-serif')
  heading.textContent = title
  svg.append(heading)
  const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' })
  const file = (title.replace(/[^a-z0-9._-]+/gi, '-') || 'chart').slice(0, 60)
  if (format === 'svg') return download(blob, file + '.svg')
  const img = new Image()
  const url = URL.createObjectURL(blob)
  try {
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = width * 3
    canvas.height = (height + 34) * 3
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    const png = await new Promise<Blob>((res, rej) =>
      canvas.toBlob(b => (b ? res(b) : rej(Error('PNG encoding failed'))), 'image/png'),
    )
    download(png, file + '.png')
  } finally {
    URL.revokeObjectURL(url)
  }
}
