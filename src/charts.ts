/** Tree-shaken Apache ECharts 6.1 Chart Studio host with ARIA descriptions, CVD decals, Observable10/Okabe-Ito palettes, rAF ResizeObserver, and publication-grade SSR SVG / 2x Retina PNG export. */
import * as echarts from 'echarts/core'
import { BarChart, LineChart, PieChart, ScatterChart } from 'echarts/charts'
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  TitleComponent,
  TooltipComponent,
} from 'echarts/components'
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers'
import type { Column, Config, Row } from './core.ts'
import { isNumber } from './core.ts'
import type { ChartExporter, ChartHost, ThemeMode } from './view.ts'
import { derivePlot, download, formatMetric, getChartTheme, paletteColors } from './view.ts'

echarts.use([
  BarChart,
  LineChart,
  ScatterChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  TitleComponent,
  LegendComponent,
  AriaComponent,
  SVGRenderer,
  CanvasRenderer,
])

function buildChartOption(
  rows: Row[],
  fields: Column[],
  cfg: Config,
  theme: ThemeMode,
  mode: 'card' | 'studio' | 'export',
  bgOverride?: string,
) {
  const { p, points, groups } = derivePlot(rows, fields, cfg)
  const tok = getChartTheme(theme)
  const pal = paletteColors(p.palette)
  const horizontal = p.plot === 'horizontal'
  const continuous = p.plot === 'scatter' && isNumber(fields.find(f => f.name === p.x)?.type || '')
  const isCompact = mode === 'card'
  const showLegend = !isCompact && (p.showLegend || groups.length > 1 || p.plot === 'donut')

  const fmtAxis = (v: number) => formatMetric(v, p.format, p.currency, true)
  const fmtVal = (v: number) => formatMetric(v, p.format, p.currency, false)

  const axisBase = {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: tok.axis, fontSize: isCompact ? 10 : 12, hideOverlap: true },
    splitLine: { show: false },
  }

  const xAxis = {
    ...axisBase,
    name: !isCompact && !horizontal ? p.x : '',
    nameLocation: 'middle',
    nameGap: 30,
    nameTextStyle: { color: tok.axis, fontSize: 12, fontWeight: 500 },
    type: continuous ? 'value' : 'category',
    data: continuous ? undefined : points.map(d => d.label),
    axisLabel: {
      ...axisBase.axisLabel,
      width: horizontal ? (isCompact ? 64 : 110) : isCompact ? 56 : 96,
      overflow: 'truncate',
      formatter: continuous ? fmtAxis : undefined,
    },
  }

  const yAxis = {
    ...axisBase,
    name: !isCompact && !horizontal ? p.y : '',
    nameTextStyle: { color: tok.axis, fontSize: 12, fontWeight: 500 },
    type: 'value',
    max: cfg.scaleMax ? Math.max(cfg.scaleMax, ...points.map(d => d.value)) : undefined,
    axisLabel: { ...axisBase.axisLabel, formatter: fmtAxis },
    splitLine: { show: true, lineStyle: { color: tok.grid, type: 'dashed' } },
  }

  // Always use richText tooltip so untrusted CSV values can never inject HTML/XSS!
  const tooltip = {
    trigger: 'item',
    renderMode: 'richText',
    backgroundColor: tok.tooltipBg,
    textStyle: { color: tok.tooltipText, fontSize: isCompact ? 11 : 12 },
    borderColor: tok.tooltipBorder,
    confine: true,
    valueFormatter: (val: unknown) => (typeof val === 'number' ? fmtVal(val) : String(val ?? '')),
  }

  const shapes = ['circle', 'rect', 'triangle', 'diamond', 'roundRect']
  const series = groups.map((name, i) => ({
    name: p.color ? name : p.y,
    type: p.plot === 'horizontal' ? 'bar' : p.plot === 'area' ? 'line' : p.plot,
    data: points.map(d => (d.group !== name ? null : continuous ? [+d.label, d.value] : d.value)),
    stack: groups.length > 1 && ['bar', 'horizontal'].includes(p.plot) ? 'groups' : undefined,
    connectNulls: true,
    barMaxWidth: isCompact ? 34 : 52,
    symbol: shapes[i % shapes.length],
    symbolSize: p.plot === 'scatter' ? (isCompact ? 8 : 11) : isCompact ? 5 : 7,
    smooth: p.plot === 'line' || p.plot === 'area' ? 0.15 : false,
    areaStyle: p.plot === 'area' ? { opacity: 0.22 } : undefined,
    itemStyle: {
      color: pal[i % pal.length],
      borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0],
    },
  }))

  const titleBlock =
    mode === 'export'
      ? {
          text: cfg.title || 'FlowSQL Chart',
          subtext: cfg.subtitle || (p.y + ' by ' + p.x + ' · ' + points.length + ' points'),
          left: 24,
          top: 16,
          textStyle: { color: tok.text, fontSize: 18, fontWeight: 700 },
          subtextStyle: { color: tok.axis, fontSize: 12 },
        }
      : undefined

  const legendBlock = showLegend
    ? {
        show: true,
        bottom: mode === 'export' ? 14 : 4,
        type: 'scroll',
        textStyle: { color: tok.axis, fontSize: 11 },
      }
    : { show: false }

  const grid = isCompact
    ? { top: 12, right: 12, bottom: 26, left: horizontal ? 72 : 48 }
    : mode === 'export'
      ? { top: 82, right: 32, bottom: showLegend ? 68 : 48, left: horizontal ? 128 : 74 }
      : { top: 28, right: 24, bottom: showLegend ? 56 : 42, left: horizontal ? 116 : 68 }

  const body =
    p.plot === 'donut'
      ? {
          tooltip,
          legend: legendBlock,
          series: [
            {
              type: 'pie',
              radius: isCompact ? ['46%', '78%'] : ['44%', '72%'],
              center: ['50%', mode === 'export' ? '55%' : showLegend ? '46%' : '50%'],
              label: { show: !isCompact, color: tok.text, fontSize: 11, formatter: '{b}: {d}%' },
              data: points.map((d, i) => ({
                value: d.value,
                name: d.label + (p.color ? ' · ' + d.group : ''),
                itemStyle: { color: pal[(p.color ? groups.indexOf(d.group) : i) % pal.length] },
              })),
            },
          ],
        }
      : {
          tooltip,
          legend: legendBlock,
          grid,
          xAxis: horizontal ? yAxis : xAxis,
          yAxis: horizontal ? xAxis : yAxis,
          series,
        }

  return {
    ...body,
    title: titleBlock,
    color: pal,
    animation: false,
    backgroundColor: bgOverride ?? 'transparent',
    aria: {
      enabled: true,
      decal: { show: p.decal },
    },
  } as echarts.EChartsCoreOption
}

export const drawEChart: ChartHost = (el, rows, fields, cfg, theme = 'dark', mode = 'card') => {
  const { points } = derivePlot(rows, fields, cfg)
  if (!points.length) {
    el.textContent = 'Select a numeric Y column.'
    return () => {}
  }

  // Hybrid renderer: SVG by default (infinitely crisp under DAG zoom); Canvas only for huge scatter/line sets
  const useCanvas = mode === 'studio' && points.length > 1200
  const chart = echarts.init(el, undefined, {
    renderer: useCanvas ? 'canvas' : 'svg',
    devicePixelRatio: useCanvas ? Math.max(window.devicePixelRatio || 1, 2) : undefined,
  })
  chart.setOption(buildChartOption(rows, fields, cfg, theme, mode))

  let raf = 0
  const ro = new ResizeObserver(entries => {
    const rect = entries[0]?.contentRect
    const w = rect ? rect.width : el.clientWidth
    const h = rect ? rect.height : el.clientHeight
    if (w <= 0 || h <= 0 || chart.isDisposed()) return
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
      if (!chart.isDisposed() && el.isConnected) {
        chart.resize({ width: Math.floor(w), height: Math.floor(h), animation: { duration: 0 } })
      }
    })
  })
  ro.observe(el)

  return () => {
    cancelAnimationFrame(raf)
    ro.disconnect()
    if (!chart.isDisposed()) chart.dispose()
  }
}

export const exportEChart: ChartExporter = async (
  _el,
  rows,
  fields,
  cfg,
  format,
  title,
  bgTheme = 'dark',
) => {
  const { points } = derivePlot(rows, fields, cfg)
  if (!points.length) throw Error('Choose numeric data before exporting.')
  const resolvedTheme: ThemeMode = bgTheme === 'light' ? 'light' : 'dark'
  const bgColor = bgTheme === 'transparent' ? 'transparent' : bgTheme === 'light' ? '#ffffff' : '#121720'
  const exportCfg: Config = { ...cfg, title }
  const option = buildChartOption(rows, fields, exportCfg, resolvedTheme, 'export', bgColor)
  const slug = (title.replace(/[^a-z0-9._-]+/gi, '-') || 'chart').slice(0, 60)

  if (format === 'svg') {
    const tmp = echarts.init(null as unknown as HTMLElement, undefined, {
      renderer: 'svg',
      ssr: true,
      width: 1120,
      height: 660,
    })
    try {
      tmp.setOption(option)
      const svgStr = tmp.renderToSVGString({ useViewBox: true })
      download(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }), slug + '.svg')
    } finally {
      tmp.dispose()
    }
    return
  }

  // Publication-grade 2x Retina PNG via offscreen ECharts Canvas renderer
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:1120px;height:660px;pointer-events:none;'
  document.body.append(host)
  const tmp = echarts.init(host, undefined, {
    renderer: 'canvas',
    width: 1120,
    height: 660,
    devicePixelRatio: 2,
  })
  try {
    tmp.setOption(option)
    const dataUrl = tmp.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: bgColor === 'transparent' ? undefined : bgColor,
    })
    const res = await fetch(dataUrl)
    const blob = await res.blob()
    download(blob, slug + '.png')
  } finally {
    tmp.dispose()
    host.remove()
  }
}
