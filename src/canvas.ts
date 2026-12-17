import type {Step,Results,Kind,Row,Column,Config} from './core.ts'
import {need,selfLabel,aggregateName,resolveChart} from './core.ts'
import {button,icon,initials,number,esc,switcher} from './view.ts'
import {labels} from './demo.ts'
export function cardSize(step:Step) {
  switch(step.kind){case 'chart':return {w:350,h:264};case 'join':return {w:224,h:156};default:return {w:206,h:143}}
}
export function visibleSteps(steps:Step[],fold:boolean) {
  if(!fold)return steps
  return steps.filter(s=>!['enrich','customers'].includes(s.id)).map(s=>{
    if(s.id==='orders')return {...s,x:s.x+290}
    if(s.id==='join')return {...s,inputs:s.inputs.map(id=>id==='enrich'?'orders':id)}
    return s
  })
}
export function anchor(step:Step,side:'in'|'out',port=0) {
  const {w,h}=cardSize(step)
  return {x:step.x+(side==='out'?w:0),y:step.y+h*(side==='in'&&step.kind==='join'?(port===0?.34:.72):.5)}
}
export function spline(a:{x:number;y:number},b:{x:number;y:number}) {
  const delta=Math.max(46,Math.abs(b.x-a.x)*.49)
  return 'M '+a.x+' '+a.y+' C '+(a.x+delta)+' '+a.y+', '+(b.x-delta)+' '+b.y+', '+b.x+' '+b.y
}
export function wires(steps:Step[],results:Results,fold:boolean) {
  const nodes=visibleSteps(steps,fold)
  let paths='',tags=''
  for(const end of nodes)end.inputs.forEach((src,slot)=>{
    const start=nodes.find(s=>s.id===src);if(!start)return
    const a=anchor(start,'out'),b=anchor(end,'in',slot),path=spline(a,b)
    const source=fold&&src==='orders'&&end.id==='join'?results.enrich:results[src]
    const alert=source?.alerts.find(d=>d.kind==='fan')||source?.alerts[0]
    const cls=alert?'danger':''
    const name=source?.error?'Error':source?number(source.count)+' rows':'…'
    const pathId=esc(end.id)+':'+slot
    paths+='<path class="wire '+cls+'" d="'+path+'"/><path class="hit" data-disconnect="'+pathId+'" d="'+path+'"><title>Double-click to disconnect</title></path>'
    tags+='<button class="edge-label '+cls+'" style="left:'+((a.x+b.x)/2)+'px;top:'+((a.y+b.y)/2)+'px" data-act="edge:'+pathId+'" title="Inspect connection · double-click the wire to disconnect">'+esc(name)+(alert?'<b>'+icon('warning',11)+esc(alert.text)+'</b>':'')+'</button>'
  })
  return '<svg class="wires" width="1" height="1">'+paths+'<path id="live-wire"/></svg>'+tags
}
export function card(step:Step,selected:string,results:Results,fold:boolean) {
  const s=step,c=s.cfg,res=results[s.id],{w,h}=cardSize(s),alert=res?.alerts[0],isChart=s.kind==='chart'
  const fan=alert?.kind==='fan'
  const label=s.kind==='join'&&s.id!=='enrich'?c.mode+' JOIN':selfLabel(s)
  let body=''
  const line=(k:string,v:string)=>'<div class="kv"><span>'+esc(k)+'</span><strong title="'+esc(v)+'">'+esc(v)+'</strong></div>'
  if(res?.error)body='<div class="node-error">'+icon('warning',14)+esc(res.error.slice(0,72))+'</div>'
  else if(isChart){
    const p=resolveChart(c,res?.fields||[]),total=(res?.chartRows||[]).reduce((sum,d)=>sum+Number(d[p.y]||0),0)
    body='<div class="plot" data-chart="'+esc(s.id)+'"></div><div class="chart-bottom"><span>'+(p.y==='revenue'?'$':'')+number(total)+' <small>total</small></span>'+button('save:svg','download','Export SVG','SVG')+button('save:png','download','Export PNG','PNG')+'</div>'
  }else if(s.kind==='source'){
    const fields=res?.fields||[]
    body='<div class="source-count"><b>'+number(res?.count||0)+'</b> rows <i>·</i> '+fields.length+' columns</div><p class="source-field">'+icon('preview',13)+esc(fields.slice(0,2).map(f=>f.name).join(', '))+(fields.length>2?' …':'')+'</p>'
  }else if(s.kind==='join')body=line('Type',c.mode||'LEFT')+line('On',(c.left||'–')+' = '+(c.right||'–'))
  else if(s.kind==='aggregate')body=line('Group by',c.group||'All rows')+line('Metric',(c.fn||'SUM')+'('+(c.metric||'*')+')')
  else if(s.kind==='derive')body=line('Column',c.alias||'New column')+line('SQL',c.expr||'–')
  else body=line('Column',c.column||'Select a field')+line('Condition',(c.op||'=')+' '+(c.value||''))
  const status=alert?'<span class="amber">'+icon('warning',13)+esc(alert.text)+'</span>':res?.error?'<span class="amber">Check setup</span>':res?'<span class="good">'+icon('check',13)+number(res.count)+' rows</span>':'<span>Running…</span>'
  const prep=fold&&s.id==='orders'
  return '<article tabindex="0" aria-label="'+esc(label)+'" data-id="'+esc(s.id)+'" class="node '+s.kind+(selected===s.id?' selected':'')+(alert?' warn':'')+(res?.error?' faulty':'')+'" style="width:'+w+'px;height:'+h+'px;left:'+s.x+'px;top:'+s.y+'px">'+
    '<header>'+initials(s)+'<strong title="'+esc(label)+'">'+esc(label)+'</strong>'+button('node-menu','dots','Node menu')+'</header>'+
    '<section>'+body+'</section>'+
    (!isChart?'<footer>'+(prep?button('expand','plus','Show customers and lookup','Customers','expand'):status)+button('visualize','chart','Visualize '+label,'Visualize →','quick')+'</footer>':'')+
    Array.from({length:need(s.kind)},(_,i)=>'<button data-port="in" data-slot="'+i+'" title="'+(s.kind==='join'?(i===0?'Left':'Right')+' input':'Input')+'" class="port in" style="top:'+(anchor(s,'in',i).y-s.y)+'px"></button>').join('')+
    '<button data-port="out" class="port out" title="Connect output" style="top:'+(h/2)+'px"></button></article>'
}
export function palette() {
  return (Object.keys(labels) as Kind[]).map(k=>'<button class="palette-item '+k+'" draggable="true" data-act="add:'+k+'" title="Add '+labels[k]+'"><span class="mark '+k+'">'+icon(k,18)+'</span><span>'+labels[k]+'</span></button>').join('')
}

