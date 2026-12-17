import type {Kind,Step,Result,Config,Column,Row,Plot,Profile,Results} from './core.ts'
import {isNumber,resolveChart,plots,selfLabel} from './core.ts'

const paths:Record<string,string>={
  source:'M3 5c0-4 18-4 18 0s-18 4-18 0v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0',
  filter:'M3 4h18l-7 9v6l-4 2v-8z',
  join:'M15 12a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0m7 0a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0',
  aggregate:'M19 7V4H5l8 8-8 8h14v-3',
  derive:'M4 19l9-9m-7 1 7 7m-4 2 4-15c1-3 4-3 6-1',
  chart:'M3 3v18h18M8 16V9m5 7V5m5 11v-4',
  play:'M6 4v16l13-8Z',plus:'M12 5v14M5 12h14',minus:'M5 12h14',
  fit:'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5',
  reset:'M4 5v6h6M4 11A8 8 0 1 1 6 18',
  upload:'M12 16V3m-6 6 6-6 6 6M4 15v5h16v-5',
  down:'M6 9l6 6 6-6',close:'M6 6l12 12m0-12L6 18',check:'M4 13l5 5L20 6',
  warning:'M12 3 2 21h20L12 3Zm0 6v5m0 3v.2',left:'m15 6-6 6 6 6',
  right:'m9 6 6 6-6 6',code:'m7 7-5 5 5 5m10-10 5 5-5 5m-3-13-4 16',
  preview:'M3 4h18v16H3zM3 9h18M9 9v11m6-11v11',
  copy:'M8 8h12v13H8zM4 16V3h12',
  download:'M12 3v12m-6-6 6 6 6-6M4 17v4h16v-4',dots:'M5 12h.1m6.9 0h.1m6.9 0h.1',
  clear:'M3 6h18M9 6V3h6v3m3 0-1 15H7L6 6m4 5v6m4-6v6',
  edit:'m4 16 13-13 4 4-13 13-5 1zM14 6l4 4',
  bar:'M4 20V9h3v11zm7 0V3h3v17zm7 0V13h3v7z',
  horizontal:'M4 4h12v3H4zm0 7h17v3H4zm0 7h8v3H4z',
  line:'M3 18l6-8 5 4 7-10', area:'M3 20V12l5-6 6 8 7-9v15z',
  scatter:'M3 3v18h18M8 15h.5M12 8h.5M16 13h.5M20 5h.5',
  donut:'M12 3a9 9 0 1 0 9 9h-5a4 4 0 1 1-4-4V3Zm3 0v6h6a9 9 0 0 0-6-6Z',
  info:'M12 10v7m0-11v.5M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  move:'M3 12h18m-9-9v18M3 12l3-3m-3 3 3 3m15-3-3-3m3 3-3 3M12 3 9 6m3-3 3 3m-3 15-3-3m3 3 3-3',
  menu:'M3 6h18M3 12h18M3 18h18',folder:'M3 5h7l2 3h9v12H3z',
  undo:'m9 5-6 6 6 6m-6-6h11q7 0 7 8',redo:'m15 5 6 6-6 6m6-6H10q-7 0-7 8',
  arrow:'M4 12h16m-6-6 6 6-6 6',flash:'M14 2 4 14h7l-1 8 10-13h-7z',
  settings:'M3 7h5m4 0h9M8 5h4v4H8zm-5 12h9m4 0h5m-9-2h4v4h-4z',
  shield:'M12 3 4 6v6q0 6 8 10 8-4 8-10V6zM8 12l3 3 5-6',
  link:'M9 15l6-6m-5-1 3-3a4 4 0 0 1 6 6l-3 3m-6-4-5 5a4 4 0 0 0 6 6l3-3'
}
export const esc=(value:unknown)=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
export const icon=(key:string,size=16)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(key==='dots'?3.4:1.7)+'" stroke-linecap="round" stroke-linejoin="round"><path d="'+(paths[key]||paths.info)+'"/></svg>'
export const button=(action:string,key:string,title:string,text='',cls='')=>'<button type="button" class="'+cls+'" data-act="'+esc(action)+'" title="'+esc(title)+'" aria-label="'+esc(title)+'">'+(key?icon(key):'')+(text?'<span>'+esc(text)+'</span>':'')+'</button>'
export const opts=(items:string[],selected?:string,blank?:string)=> (blank!=null?'<option value="">'+esc(blank)+'</option>':'')+items.map(i=>'<option value="'+esc(i)+'" '+(i===selected?'selected':'')+'>'+esc(i)+'</option>').join('')
export const number=(x:number)=>x.toLocaleString('en-US',{maximumFractionDigits:2})
export function tiny(value:number) {return Math.abs(value)>=1000000?+(value/1e6).toFixed(1)+'M':Math.abs(value)>=1000?+(value/1000).toFixed(1)+'k':number(value)}
export const colors=['#9489ff','#49d9c4','#57b9fa','#ee96db','#f9b35b','#68df88','#fb7d87','#c5aeff']
export const titles:Record<Plot,string>={bar:'Bar',horizontal:'Horizontal bar',line:'Line',area:'Area',scatter:'Scatter',donut:'Pie / Donut'}
export function switcher(c:Config) {
  return '<div class="switcher" aria-label="Chart types">'+plots.map(p=>button('plot:'+p,p,titles[p],'',p===(c.plot||'bar')?'on':'')).join('')+'</div>'
}
export const toolKey=(s:Step)=>s.kind==='chart'?'chart':s.kind
export const initials=(s:Step)=>'<span class="mark '+s.kind+'">'+icon(toolKey(s),18)+'</span>'
export function distribution(f:Profile) {
  const top=Math.max(1,...f.bins)
  return '<div class="hist" aria-label="Distribution of up to 512 rows" title="Up to 512 rows · '+(isNumber(f.type)?'equal-width bins':'most frequent values')+'">'+f.bins.map(n=>'<i style="height:'+Math.max(2,Math.round(20*n/top))+'px"></i>').join('')+'</div>'
}
export function download(blob:Blob,name:string) {
  const url=URL.createObjectURL(blob),a=document.createElement('a')
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
export function renderDataRow(row:Row,fields:Column[],index:number) {
  return '<tr><td class="index">'+index+'</td>'+fields.map(f=>{
    const v=row[f.name],value=v==null?'<em>NULL</em>':esc(typeof v==='number'&&!Number.isInteger(v)?+v.toFixed(6):v)
    return '<td title="'+esc(v)+'">'+value+'</td>'
  }).join('')+'</tr>'
}
export type ChartHost=(el:HTMLElement,rows:Row[],fields:Column[],cfg:Config)=>()=>void
export function derivePlot(rows:Row[],fields:Column[],cfg:Config) {
  const p=resolveChart(cfg,fields),values=rows.filter(r=>r[p.y]!=null&&Number.isFinite(+r[p.y]!))
  const groups=[...new Set(values.map(r=>p.color?String(r[p.color]??'NULL'):'All'))]
  const points=values.map(r=>({label:String(r[p.x]??'NULL'),value:Number(r[p.y]),group:p.color?String(r[p.color]??'NULL'):'All'}))
  return {p,points,groups}
}
export async function exportChart(el:HTMLElement,format:string,title:string) {
  const original=el.querySelector('svg')
  if(!original)throw Error('Choose numeric data before exporting.')
  const svg=original.cloneNode(true) as SVGSVGElement
  const rect=original.viewBox.baseVal,width=rect.width||el.clientWidth||320,height=rect.height||el.clientHeight||200
  svg.setAttribute('xmlns','http://www.w3.org/2000/svg')
  svg.setAttribute('viewBox','0 -32 '+width+' '+(height+32))
  svg.setAttribute('width',String(width*2));svg.setAttribute('height',String((height+32)*2))
  const bg=document.createElementNS('http://www.w3.org/2000/svg','rect')
  bg.setAttribute('x','0');bg.setAttribute('y','-32');bg.setAttribute('width',String(width));bg.setAttribute('height',String(height+32));bg.setAttribute('fill','#121720');svg.prepend(bg)
  const heading=document.createElementNS('http://www.w3.org/2000/svg','text')
  heading.setAttribute('x','12');heading.setAttribute('y','-9');heading.setAttribute('fill','#f3f4ff')
  heading.setAttribute('font-size','13');heading.setAttribute('font-family','Arial, sans-serif')
  heading.textContent=title;svg.append(heading)
  const blob=new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml;charset=utf-8'})
  const file=(title.replace(/[^a-z0-9._-]+/gi,'-')||'chart').slice(0,60)
  if(format==='svg')return download(blob,file+'.svg')
  const img=new Image(),url=URL.createObjectURL(blob)
  try{
    img.src=url;await img.decode()
    const canvas=document.createElement('canvas');canvas.width=width*3;canvas.height=(height+32)*3
    canvas.getContext('2d')!.drawImage(img,0,0,canvas.width,canvas.height)
    const png=await new Promise<Blob>((res,rej)=>canvas.toBlob(b=>b?res(b):rej(Error('PNG encoding failed')),'image/png'))
    download(png,file+'.png')
  }finally{URL.revokeObjectURL(url)}
}

