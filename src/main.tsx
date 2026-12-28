import { useLayoutEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { drawEChart, exportEChart } from './charts.ts'
import { executeDuck } from './duck.ts'
import { overlays, stageMarkup, topbar } from './shell.ts'
import { mountStudio } from './studio.ts'
import './style.css'

// Each island delegates high-frequency pointer and ECharts 6 updates to the shared studio controller.
// This keeps drag events outside React's commit loop and preserves 100% parity with the standalone portable edition.
function Toolbar() {
  return <header className="topbar" dangerouslySetInnerHTML={{ __html: topbar(false) }} />
}
function Canvas() {
  return <section aria-label="Pipeline canvas" className="stage" dangerouslySetInnerHTML={{ __html: stageMarkup() }} />
}
function Inspector() {
  return <section aria-label="Node inspector" className="drawer" />
}
function Studio() {
  const root = useRef<HTMLElement>(null)
  useLayoutEffect(() => mountStudio(root.current!, executeDuck, drawEChart, false, exportEChart), [])
  return (
    <main ref={root} className="app bg-obsidian text-slate-100">
      <Toolbar />
      <Canvas />
      <Inspector />
      <div dangerouslySetInnerHTML={{ __html: overlays() }} />
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Studio />)
