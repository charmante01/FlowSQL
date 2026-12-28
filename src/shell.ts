/** Application shell markup: Linear/MotherDuck-inspired topbar, lens switcher, 11-node toolbar, interactive minimap, and accessible overlays. */
import { palette } from './canvas.ts'
import { button, icon } from './view.ts'

export function topbar(local: boolean) {
  return (
    '<div class="brand"><svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><path d="M4 7h22m-22 9h15m-15 9h7" stroke="#9889ff" stroke-width="4" stroke-linecap="round"/><circle cx="26" cy="7" r="4" fill="#aea5ff"/><circle cx="19" cy="16" r="4" fill="#8b75ff"/><circle cx="11" cy="25" r="4" fill="#6855da"/></svg><b>Flow<span>SQL</span></b><span class="ver">2.0</span></div>' +
    '<div class="doc">' +
    icon('folder', 16) +
    '<span id="project-title">E-Commerce Revenue Bug Hunt</span>' +
    button('project', 'down', 'Scenarios & project menu') +
    '</div>' +
    '<div class="lens-bar" role="radiogroup" aria-label="Canvas lens">' +
    '<button type="button" role="radio" aria-checked="true" class="lens-btn on" data-act="lens:health" title="Show data health & cardinality alerts">Health</button>' +
    '<button type="button" role="radio" aria-checked="false" class="lens-btn" data-act="lens:delta" title="Show row-count % deltas on wires">Delta</button>' +
    '<button type="button" role="radio" aria-checked="false" class="lens-btn" data-act="lens:timing" title="Show per-node execution timing heatmap">Timing</button>' +
    '<button type="button" role="radio" aria-checked="false" class="lens-btn" data-act="lens:lineage" title="Highlight active column lineage">Lineage</button>' +
    '</div>' +
    '<div class="right">' +
    (local
      ? '<span class="edition" title="Independent zero-dependency JS preview. Use the DuckDB-WASM edition for Parquet and full SQL.">JS preview</span>'
      : '') +
    '<span id="status" role="status" aria-live="polite"></span>' +
    button('cmd-palette', 'search', 'Command Palette (Ctrl/Cmd+K)', '⌘K', 'secondary icon-k') +
    button('theme-toggle', 'sun', 'Toggle dark / light theme', '', 'secondary icon-sq') +
    button('share-link', 'share', 'Copy shareable pipeline URL', 'Share', 'secondary') +
    button('run', 'play', 'Run pipeline', 'Run', 'secondary') +
    button('export', 'code', 'Export SQL, dbt, Python, Markdown, or JSON', 'Export', 'primary') +
    '</div>'
  )
}

export function stageMarkup() {
  return (
    '<div class="world"><div id="lines"></div><div id="cards"></div></div>' +
    '<div class="toolbar" role="toolbar" aria-label="Pipeline tools">' +
    button('add-menu', 'plus', 'Browse all 11 node types & upload data', 'Add node', 'primary') +
    '<div class="palette">' +
    palette() +
    '</div><div class="toolbar-end">' +
    button('auto-layout', 'layout', 'Auto-layout DAG (L)', '', '') +
    button('pin-baseline', 'snapshot', 'Pin baseline snapshot for Diff', '', '') +
    button('undo', 'undo', 'Undo (Ctrl/Cmd+Z)') +
    button('redo', 'redo', 'Redo (Ctrl/Cmd+Shift+Z)') +
    button('fit', 'fit', 'Fit pipeline (0)') +
    '</div></div>' +
    '<div class="zoom">' +
    button('out', 'minus', 'Zoom out') +
    '<button type="button" data-act="normal" id="percent" class="num" title="Reset zoom to 100%"></button>' +
    button('in', 'plus', 'Zoom in') +
    button('fit', 'fit', 'Fit view') +
    button('toggle-minimap', 'map', 'Toggle minimap', '', 'mm-toggle') +
    '</div>' +
    '<div id="minimap" class="minimap" aria-label="Pipeline minimap container"></div>' +
    '<div class="stage-note">' +
    icon('move', 13) +
    ' Drag to pan <i>·</i> Scroll to zoom <i>·</i> ' +
    button('shortcuts', 'keyboard', 'Keyboard shortcuts (?)', '?', 'help-key') +
    '</div>' +
    '<div class="mini-alert" hidden></div>'
  )
}

export function overlays() {
  return (
    '<div id="popover" hidden></div>' +
    '<div id="modal" hidden></div>' +
    '<div id="notice" role="status" aria-live="polite" hidden></div>' +
    '<input id="upload" type="file" accept=".csv,.parquet,.json,.ndjson" hidden/>' +
    '<input id="import-json" type="file" accept=".json,.flowsql.json" hidden/>'
  )
}

export const shell = (local: boolean) =>
  '<main class="app bg-obsidian text-slate-100"><header class="topbar">' +
  topbar(local) +
  '</header><section aria-label="Pipeline canvas" class="stage">' +
  stageMarkup() +
  '</section><section aria-label="Node inspector" class="drawer"></section>' +
  overlays() +
  '</main>'
