/** Upgraded zero-dependency SVG chart renderer for portable/FlowSQL-Preview.html with CVD-safe palettes, light/dark themes, and formatted ticks. */
import type { ChartHost } from './view.ts'
import { derivePlot, esc, formatMetric, getChartTheme, paletteColors } from './view.ts'

export const drawPortable: ChartHost = (el, rows, fields, cfg, theme = 'dark', mode = 'card') => {
  const { p, points, groups } = derivePlot(rows, fields, cfg)
  if (!points.length) {
    el.textContent = 'Select a numeric Y column.'
    return () => {}
  }
  const tok = getChartTheme(theme)
  const pal = paletteColors(p.palette)
  const isStudio = mode === 'studio'
  const w = isStudio ? 720 : 346
  const h = isStudio ? 390 : 168
  const x0 = isStudio ? 64 : 44
  const y0 = isStudio ? 18 : 10
  const y1 = h - (isStudio ? 42 : 26)
  const x1 = w - (isStudio ? 20 : 10)

  const extent = points.map(d => d.value)
  const hi = Math.max(1, cfg.scaleMax || 0, ...extent)
  const lo = Math.min(0, ...extent)
  const range = hi - lo || 1
  const color = (i: number) => pal[(p.color ? groups.indexOf(points[i].group) : p.plot === 'donut' ? i : 0) % pal.length]
  const y = (v: number) => y1 - ((v - lo) * (y1 - y0)) / range
  const step = (x1 - x0) / points.length
  const continuous = p.plot === 'scatter' && points.every(d => Number.isFinite(+d.label))
  const minx = Math.min(...points.map(d => +d.label))
  const maxx = Math.max(...points.map(d => +d.label))
  const x = (i: number) =>
    continuous ? x0 + 8 + ((+points[i].label - minx) * (x1 - x0 - 16)) / (maxx - minx || 1) : x0 + step * (i + 0.5)
  const fmtTick = (v: number) => formatMetric(v, p.format, p.currency, true)
  const fmtFull = (v: number) => formatMetric(v, p.format, p.currency, false)
  const txt = (tx: number, ty: number, v: string, anchor = 'middle') =>
    '<text x="' +
    tx +
    '" y="' +
    ty +
    '" text-anchor="' +
    anchor +
    '" font-size="' +
    (isStudio ? 11 : 10) +
    '" fill="' +
    tok.axis +
    '" font-family="Inter, Arial, sans-serif">' +
    esc(v) +
    '</text>'

  let pieces = ''
  if (p.plot === 'donut') {
    let angle = -Math.PI / 2
    const total = points.reduce((a, d) => a + Math.abs(d.value), 0) || 1
    const rad = isStudio ? 120 : 58
    const strokeW = isStudio ? 52 : 30
    points.forEach((d, i) => {
      const end = angle + (Math.abs(d.value) / total) * (Math.PI * 2 - 0.00001)
      const at = (a: number) => w / 2 + rad * Math.cos(a) + ' ' + (h / 2 + rad * Math.sin(a))
      pieces +=
        '<path data-point="' +
        i +
        '" fill="none" stroke="' +
        color(i) +
        '" stroke-width="' +
        strokeW +
        '" d="M ' +
        at(angle) +
        ' A ' +
        rad +
        ' ' +
        rad +
        ' 0 ' +
        (end - angle > Math.PI ? 1 : 0) +
        ' 1 ' +
        at(end) +
        '"/>'
      angle = end
    })
    pieces += txt(w / 2, h / 2 + 4, fmtTick(total))
  } else if (p.plot === 'horizontal') {
    const band = (h - 18) / points.length
    const leftPad = isStudio ? 112 : 76
    const dx = (v: number) => leftPad + ((w - leftPad - 34) * (v - lo)) / range
    points.forEach((d, i) => {
      const top = 8 + band * i
      pieces +=
        '<rect data-point="' +
        i +
        '" x="' +
        Math.min(dx(0), dx(d.value)) +
        '" y="' +
        top +
        '" width="' +
        Math.max(1, Math.abs(dx(d.value) - dx(0))) +
        '" height="' +
        band * 0.7 +
        '" rx="3" fill="' +
        color(i) +
        '"/>'
      if (i % Math.ceil(points.length / (isStudio ? 12 : 7)) === 0) {
        pieces +=
          txt(leftPad - 8, top + band * 0.35 + 4, d.label.slice(0, isStudio ? 16 : 11), 'end') +
          txt(dx(d.value) + 4, top + band * 0.35 + 4, fmtTick(d.value), 'start')
      }
    })
  } else {
    for (let i = 0; i <= 4; i++) {
      const v = lo + (range * i) / 4
      const gy = y(v)
      pieces +=
        '<path d="M' + x0 + ' ' + gy + 'H' + x1 + '" stroke="' + tok.grid + '" stroke-dasharray="3 3"/>' + txt(x0 - 6, gy + 3, fmtTick(v), 'end')
    }
    if (p.plot === 'line' || p.plot === 'area') {
      groups.forEach((group, g) => {
        const idx = points.flatMap((d, i) => (d.group === group ? [i] : []))
        if (!idx.length) return
        const path = 'M' + idx.map(i => x(i) + ' ' + y(points[i].value)).join(' L')
        if (p.plot === 'area') {
          pieces +=
            '<path d="' +
            path +
            ' L' +
            x(idx[idx.length - 1]) +
            ' ' +
            y(0) +
            ' L' +
            x(idx[0]) +
            ' ' +
            y(0) +
            ' Z" fill="' +
            pal[g % pal.length] +
            '" opacity=".2"/>'
        }
        pieces += '<path d="' + path + '" stroke-width="2.5" fill="none" stroke="' + pal[g % pal.length] + '"/>'
      })
    }
    points.forEach((d, i) => {
      const bar = Math.min(isStudio ? 46 : 32, step * 0.64)
      if (p.plot === 'bar') {
        pieces +=
          '<rect data-point="' +
          i +
          '" x="' +
          (x(i) - bar / 2) +
          '" y="' +
          Math.min(y(0), y(d.value)) +
          '" width="' +
          bar +
          '" height="' +
          Math.max(0.5, Math.abs(y(d.value) - y(0))) +
          '" rx="3" fill="' +
          color(i) +
          '"/>'
      } else {
        pieces += '<circle data-point="' + i + '" cx="' + x(i) + '" cy="' + y(d.value) + '" r="' + (isStudio ? 5.5 : 4.5) + '" fill="' + color(i) + '"/>'
      }
      if (i % Math.ceil(points.length / (isStudio ? 10 : 6)) === 0) {
        const maxChars = isStudio ? 14 : 8
        pieces += txt(x(i), h - 8, d.label.length > maxChars ? d.label.slice(0, maxChars - 1) + '…' : d.label)
      }
    })
  }

  el.innerHTML =
    '<svg role="img" aria-label="' +
    esc(cfg.title || 'FlowSQL chart') +
    '" viewBox="0 0 ' +
    w +
    ' ' +
    h +
    '" width="100%" height="100%">' +
    pieces +
    '</svg><div class="tip" hidden></div>'
  const tip = el.querySelector('.tip') as HTMLElement
  el.onpointermove = e => {
    const index = (e.target as SVGElement).getAttribute('data-point')
    if (index == null) {
      tip.hidden = true
      return
    }
    const d = points[+index]
    tip.textContent = d.label + (p.color ? ' · ' + d.group : '') + ': ' + fmtFull(d.value)
    tip.hidden = false
  }
  el.onpointerleave = () => {
    tip.hidden = true
  }
  return () => {
    el.onpointermove = null
    el.onpointerleave = null
  }
}
