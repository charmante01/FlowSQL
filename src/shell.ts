import {button,icon} from './view.ts'
import {palette} from './canvas.ts'
export function topbar(local:boolean){
  return '<div class="brand"><svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><path d="M4 7h22m-22 9h15m-15 9h7" stroke="#9889ff" stroke-width="4" stroke-linecap="round"/><circle cx="26" cy="7" r="4" fill="#aea5ff"/><circle cx="19" cy="16" r="4" fill="#8b75ff"/><circle cx="11" cy="25" r="4" fill="#6855da"/></svg><b>Flow<span>SQL</span></b></div>'+
    '<div class="doc">'+icon('folder',17)+'<span id="project-title">E-Commerce Revenue Bug Hunt</span>'+button('project','down','Project menu')+'</div>'+
    '<div class="right">'+(local?'<span class="edition" title="Independent browser preview. Use the npm build for DuckDB, Parquet and full SQL.">JS preview</span>':'')+
    '<span id="status" role="status"></span>'+button('run','play','Run pipeline','Run','secondary')+button('export','code','Export SQL / Python','Export code','primary')+'</div>'
}
export function stageMarkup(){
  return '<div class="world"><div id="lines"></div><div id="cards"></div></div>'+
    '<div class="toolbar">'+button('add-menu','plus','Add node','Add node','primary')+
    '<div class="palette">'+palette()+'</div><div class="toolbar-end">'+button('undo','undo','Undo')+button('redo','redo','Redo')+button('fit','fit','Fit pipeline')+'</div></div>'+
    '<div class="zoom">'+button('out','minus','Zoom out')+'<button data-act="normal" id="percent" title="Reset zoom"></button>'+button('in','plus','Zoom in')+button('fit','fit','Fit view')+'</div>'+
    '<div class="stage-note">'+icon('move',14)+' Drag canvas to pan <i>·</i> Scroll to zoom</div>'+
    '<div class="mini-alert" hidden></div>'
}
export function overlays(){
  return '<div id="popover" hidden></div><div id="modal" hidden></div><div id="notice" role="status" hidden></div><input id="upload" type="file" accept=".csv,.parquet" hidden/>'
}
export const shell=(local:boolean)=>'<main class="app bg-obsidian text-slate-100"><header class="topbar">'+topbar(local)+'</header><section class="stage">'+stageMarkup()+'</section><section class="drawer"></section>'+overlays()+'</main>'

