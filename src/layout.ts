/** Zero-dependency Sugiyama layered DAG auto-layout (LR and TB orientations) with barycenter crossing reduction. */
import type { Step } from './core.ts'
import { topological } from './core.ts'

export type LayoutDirection = 'LR' | 'TB'

export function stepDimensions(step: Step): { w: number; h: number } {
  switch (step.kind) {
    case 'chart':
      return { w: 384, h: 278 }
    case 'join':
    case 'union':
      return { w: 238, h: 164 }
    case 'sql':
      return { w: 246, h: 160 }
    default:
      return { w: 220, h: 150 }
  }
}

export function autoLayout(steps: Step[], direction: LayoutDirection = 'LR'): Step[] {
  if (!steps.length) return steps
  let ordered: Step[]
  try {
    ordered = topological(steps, false)
  } catch {
    ordered = [...steps]
  }

  // 1. Longest-path layer (rank) assignment
  const rank = new Map<string, number>()
  for (const s of ordered) {
    const parents = s.inputs.filter(Boolean).filter(id => rank.has(id))
    rank.set(s.id, parents.length ? Math.max(...parents.map(id => rank.get(id)!)) + 1 : 0)
  }

  const maxRank = Math.max(0, ...rank.values())
  const layers: Step[][] = Array.from({ length: maxRank + 1 }, () => [])
  for (const s of ordered) layers[rank.get(s.id) || 0].push(s)

  // Stable initial order within each layer by current secondary coordinate
  for (const layer of layers) {
    layer.sort((a, b) => (direction === 'LR' ? a.y - b.y || a.x - b.x : a.x - b.x || a.y - b.y))
  }

  // Build adjacency for barycenter passes
  const children = new Map<string, string[]>()
  for (const s of ordered) {
    for (const inp of s.inputs) {
      if (!inp) continue
      const list = children.get(inp) || []
      list.push(s.id)
      children.set(inp, list)
    }
  }

  const indexInLayer = () => {
    const map = new Map<string, number>()
    for (const layer of layers) layer.forEach((s, i) => map.set(s.id, i))
    return map
  }

  // 2. Two-pass barycenter crossing reduction (forward + backward)
  for (let pass = 0; pass < 2; pass++) {
    let idx = indexInLayer()
    for (let r = 1; r < layers.length; r++) {
      layers[r].sort((a, b) => {
        const bary = (s: Step) => {
          const ps = s.inputs.filter(id => idx.has(id))
          return ps.length ? ps.reduce((sum, id) => sum + idx.get(id)!, 0) / ps.length : idx.get(s.id)!
        }
        return bary(a) - bary(b)
      })
      idx = indexInLayer()
    }
    for (let r = layers.length - 2; r >= 0; r--) {
      layers[r].sort((a, b) => {
        const bary = (s: Step) => {
          const cs = (children.get(s.id) || []).filter(id => idx.has(id))
          return cs.length ? cs.reduce((sum, id) => sum + idx.get(id)!, 0) / cs.length : idx.get(s.id)!
        }
        return bary(a) - bary(b)
      })
      idx = indexInLayer()
    }
  }

  // 3. Balanced coordinate assignment honoring actual card widths/heights
  const pos = new Map<string, { x: number; y: number }>()
  const colGap = 164
  const rowGap = 48

  if (direction === 'LR') {
    let cursorX = 32
    const layerHeights = layers.map(layer =>
      layer.reduce((sum, s, i) => sum + stepDimensions(s).h + (i ? rowGap : 0), 0),
    )
    const maxHeight = Math.max(0, ...layerHeights)

    layers.forEach((layer, li) => {
      const layerWidth = Math.max(...layer.map(s => stepDimensions(s).w))
      let cursorY = 48 + Math.round((maxHeight - layerHeights[li]) / 2)
      for (const s of layer) {
        pos.set(s.id, { x: Math.round(cursorX), y: Math.round(cursorY) })
        cursorY += stepDimensions(s).h + rowGap
      }
      cursorX += layerWidth + colGap
    })
  } else {
    let cursorY = 48
    const layerWidths = layers.map(layer =>
      layer.reduce((sum, s, i) => sum + stepDimensions(s).w + (i ? 56 : 0), 0),
    )
    const maxWidth = Math.max(0, ...layerWidths)

    layers.forEach((layer, li) => {
      const layerHeight = Math.max(...layer.map(s => stepDimensions(s).h))
      let cursorX = 32 + Math.round((maxWidth - layerWidths[li]) / 2)
      for (const s of layer) {
        pos.set(s.id, { x: Math.round(cursorX), y: Math.round(cursorY) })
        cursorX += stepDimensions(s).w + 56
      }
      cursorY += layerHeight + 88
    })
  }

  return steps.map(s => {
    const p = pos.get(s.id)
    return p ? { ...s, x: p.x, y: p.y } : s
  })
}
