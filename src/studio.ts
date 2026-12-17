import {compile,connect,inferAxes,isNumber,need,resolveChart,schemas,selfLabel,topological} from './core.ts'
import type {Config,Execution,Kind,Plot,Results,Row,Session,Step,Tables} from './core.ts'
import {demo,labels,sample} from './demo.ts'
import {anchor,card,cardSize,palette,spline,visibleSteps,wires} from './canvas.ts'
import {button,download,esc,exportChart,icon,number} from './view.ts'
import type {ChartHost} from './view.ts'
import {drawer} from './inspector.ts'
import type {Tab} from './inspector.ts'

export function mountStudio(app:HTMLElement,execute:Execution,drawChart:ChartHost,portable=false) {
  const $=(selector:string)=>app.querySelector(selector) as HTMLElement
  const stage=$('.stage'),world=$('.world'),panel=$('.drawer'),pop=$('#popover'),modal=$('#modal')
  const file=$('#upload') as HTMLInputElement
  let graph=demo(),tables=sample(),selected='join',tab:Tab='Preview',fold=true,showConfig=false
  let page=0,rows:Row[]=[],results:Results={},session:Session|undefined
  let tx=0,ty=0,zoom=1,busy=false,generation=0,timer=0,toastTimer=0,disposers:(()=>void)[]=[]
  let counter=0,replaceId='',disposed=false,sqlMode:'sql'|'python'='sql',running=false
  let size=Math.min(345,Math.max(235,innerHeight*.405))
  let history:Step[][]=[],future:Step[][]=[]
  const previous=()=>JSON.parse(JSON.stringify(graph)) as Step[]
  const active=()=>graph.find(s=>s.id===selected)
  const clamp=(x:number,min:number,max:number)=>Math.max(min,Math.min(max,x))
  const canvasSteps=()=>visibleSteps(graph,fold)
  const message=(e:unknown)=>e instanceof Error?e.message:String(e)
  const abort=new AbortController()
  const signal=abort.signal
  function notice(text:string) {
    const n=$('#notice');n.textContent=text;n.hidden=false
    clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>{n.hidden=true},3900)
  }
  function saveHistory(snapshot=previous()){
    history.push(snapshot);if(history.length>45)history.shift();future=[]
  }
  function transform() {
    world.style.transform='translate('+tx+'px,'+ty+'px) scale('+zoom+')'
    const unit=20*zoom
    stage.style.backgroundSize=unit+'px '+unit+'px';stage.style.backgroundPosition=tx+'px '+ty+'px'
    $('#percent').textContent=Math.round(zoom*100)+'%'
  }
  function fit() {
    const nodes=canvasSteps()
    if(!nodes.length){tx=20;ty=80;zoom=1;transform();return}
    const xmin=Math.min(...nodes.map(n=>n.x)),ymin=Math.min(...nodes.map(n=>n.y))
    const width=Math.max(...nodes.map(n=>n.x+cardSize(n).w))-xmin
    const height=Math.max(...nodes.map(n=>n.y+cardSize(n).h))-ymin
    const w=stage.clientWidth,h=stage.clientHeight
    const scale=Math.min((w-74)/width,(h-100)/height,1.26)
    zoom=clamp(scale,w<720?.51:.32,1.26)
    tx=w<720?26-xmin*zoom:(w-width*zoom)/2-xmin*zoom
    ty=56+Math.max(2,(h-101-height*zoom)/2)-ymin*zoom
    transform()
  }
  function point(clientX:number,clientY:number) {
    const box=stage.getBoundingClientRect()
    return {x:(clientX-box.left-tx)/zoom,y:(clientY-box.top-ty)/zoom}
  }
  function scale(z:number,x=stage.clientWidth/2,y=stage.clientHeight/2) {
    z=clamp(z,.22,2.5);tx=x-(x-tx)*z/zoom;ty=y-(y-ty)*z/zoom;zoom=z;transform()
  }
  function status(){
    const errors=Object.values(results).filter(r=>r.error).length,alerts=Object.values(results).flatMap(r=>r.alerts)
    $('#status').innerHTML='<i class="'+(busy?'pending':errors?'failed':'')+'"></i>'+(busy?'Running…':errors?errors+' to fix':portable?'Local preview':'DuckDB · Live')
    const mini=$('.mini-alert')
    mini.hidden=!alerts.length||!!active()
    if(!mini.hidden)mini.innerHTML=button('alert','warning',alerts[0].text,alerts[0].text)
    for(const [action,event]of [['undo',history.length],['redo',future.length]] as const)($('[data-act="'+action+'"]') as HTMLButtonElement).disabled=!event
  }
  function renderGraph(){
    disposers.forEach(fn=>fn());disposers=[]
    $('#lines').innerHTML=wires(graph,results,fold)
    $('#cards').innerHTML=canvasSteps().map(n=>card(n,selected,results,fold)).join('')
    app.querySelectorAll<HTMLElement>('[data-chart]').forEach(el=>{
      const node=graph.find(s=>s.id===el.dataset.chart)!
      const r=results[node.id]
      if(!r||r.error)return
      try{disposers.push(drawChart(el,r.chartRows||r.rows,r.fields,node.cfg))}catch(e){el.textContent=message(e)}
    })
    status()
  }
  function inspect(){
    const s=active()
    panel.hidden=!s
    panel.style.height=clamp(size,175,Math.max(180,app.clientHeight-210))+'px'
    if(!s){panel.innerHTML='';return}
    panel.innerHTML=drawer(s,graph,tables,results,tab,page,rows,showConfig)
    const prev=panel.querySelector<HTMLButtonElement>('[data-act="prev"]'),next=panel.querySelector<HTMLButtonElement>('[data-act="next"]')
    if(prev)prev.disabled=page===0
    if(next)next.disabled=(page+1)*20>=(results[s.id]?.count||0)
  }
  function choose(id:string,config=false,nextTab:Tab='Preview') {
    const step=graph.find(n=>n.id===id)
    selected=id;tab=nextTab;page=0;rows=results[id]?.rows||[];showConfig=config||step?.kind==='chart'||!!results[id]?.error
    if(fold&&(id==='enrich'||id==='customers')){fold=false;renderGraph();requestAnimationFrame(fit)}
    app.querySelectorAll<HTMLElement>('.node').forEach(node=>node.classList.toggle('selected',node.dataset.id===id))
    inspect();status()
  }
  async function changePage(delta:number){
    const id=selected,current=session,n=page+delta
    if(!current||n<0||n*20>=results[id].count)return
    try{
      const data=await current.page(id,n*20,20)
      if(current===session&&id===selected){rows=data;page=n;inspect()}
    }catch(e){notice(message(e))}
  }
  async function executeLatest(){
    if(running||disposed)return
    const rev=generation, snapshot=previous()
    running=true
    try{
      const next=await execute(snapshot,tables)
      if(disposed||generation!==rev){await next.close();return}
      const old=session;session=next;results=next.results
      rows=results[selected]?.rows||[];page=0
      busy=false;renderGraph();inspect()
      if(old)await old.close()
    }catch(e){
      busy=false;notice(message(e));status()
      $('#status').textContent='Engine error'
      panel.innerHTML='<div class="banner error"><strong>Execution failed</strong><span>'+esc(message(e))+'</span>'+button('run','reset','Try again','Retry')+'</div>'
    }finally{running=false;if(generation!==rev&&!disposed)void executeLatest()}
  }
  function run(delay=0) {
    generation++;busy=true;status();clearTimeout(timer)
    timer=window.setTimeout(()=>void executeLatest(),delay)
  }
  function update(change:()=>void){
    saveHistory();change()
    renderGraph();inspect();run(70)
  }
  function undo(redo:boolean) {
    const source=redo?future:history,other=redo?history:future
    if(!source.length)return
    other.push(previous());graph=source.pop()!
    if(!active())selected=''
    if(!graph.some(s=>s.id==='enrich'))fold=false
    renderGraph();inspect();run()
  }
  function showMenu(html:string,x:number,y:number){
    pop.innerHTML=html;pop.hidden=false
    pop.style.left=clamp(x,8,innerWidth-pop.offsetWidth-8)+'px'
    pop.style.top=clamp(y,8,innerHeight-pop.offsetHeight-8)+'px'
  }
  function add(kind:Kind,source='',pos?:{x:number;y:number},dataset=''){
    const src=canvasSteps().find(s=>s.id===source)
    const fields=results[source]?.fields||[],names=fields.map(f=>f.name),numeric=fields.find(f=>isNumber(f.type)&&!f.name.endsWith('_id'))?.name||''
    const cfg:Config=kind==='source'?{dataset:dataset||'orders'}:kind==='filter'?{column:names[0],op:'=',value:String(results[source]?.rows[0]?.[names[0]]??'')}:
      kind==='join'?{mode:'LEFT',left:names[0]}:kind==='aggregate'?{group:fields.find(f=>!isNumber(f.type))?.name,fn:numeric?'SUM':'COUNT',metric:numeric}:
      kind==='derive'?{alias:'new_value',expr:numeric?'"'+numeric.replaceAll('"','""')+'" * 1.2':'1'}:{...inferAxes(fields),plot:'bar',limit:12,title:'New chart',order:'DESC'}
    const id='node_'+(++counter)
    const label=kind==='source'?tables[cfg.dataset!].name:labels[kind]
    const center=point(stage.clientWidth/2,stage.getBoundingClientRect().top+stage.clientHeight/2)
    const nb:Step={id,kind,cfg,label,inputs:Array.from({length:need(kind)},(_,i)=>i===0?source:''),x:pos?.x??(src?src.x+cardSize(src).w+115:center.x-100),y:pos?.y??(src?src.y:center.y-75)}
    if(!pos)while(canvasSteps().some(n=>Math.abs(n.x-nb.x)<cardSize(n).w+15&&Math.abs(n.y-nb.y)<cardSize(n).h+15))nb.y+=185
    saveHistory();graph=[...graph,nb];renderGraph();choose(id,true);run()
    const bounds=cardSize(nb)
    if((nb.x+bounds.w)*zoom+tx>stage.clientWidth||nb.x*zoom+tx<0||(nb.y+bounds.h)*zoom+ty>stage.clientHeight||nb.y*zoom+ty<46){
      tx=(stage.clientWidth-bounds.w*zoom)/2-nb.x*zoom
      ty=Math.max(58,(stage.clientHeight-bounds.h*zoom)/2)-nb.y*zoom;transform()
    }
  }
  function remove(){
    const id=selected
    update(()=>{graph=graph.filter(s=>s.id!==id).map(s=>({...s,inputs:s.inputs.map(i=>i===id?'':i)}));fold=false;selected=''})
  }
  function removeWire(target:string,slot:number){
    const s=graph.find(n=>n.id===target)
    if(!s)return
    update(()=>{s.inputs[slot]='';fold=false});choose(target,true)
  }
  function attach(source:string,target:string,slot:number){
    try{
      const next=connect(graph,source,target,slot)
      const s=next.find(n=>n.id===target)!
      s.cfg={...s.cfg}
      const fields=results[source]?.fields||[],first=fields[0]?.name
      if(s.kind==='join'){
        const opposite=slot===0?s.cfg.right:s.cfg.left
        const key=fields.find(f=>f.name===opposite)?.name||first
        if(slot===0)s.cfg.left=key;else s.cfg.right=key
      }else if(s.kind==='filter')s.cfg.column=first
      else if(s.kind==='aggregate'&&!s.cfg.metric){s.cfg.fn='COUNT';s.cfg.metric=''}
      else if(s.kind==='chart')Object.assign(s.cfg,inferAxes(fields))
      update(()=>{graph=next;fold=false});choose(target,true)
    }catch(e){notice(message(e))}
  }
  function editConfig(field:string,value:unknown){
    const step=active();if(!step)return
    update(()=>{
      step.cfg={...step.cfg,[field]:value}
      if(field==='y')delete step.cfg.scaleMax
      if(field==='dataset')step.label=tables[step.cfg.dataset!]?.name||'Source'
      if(field==='fn'&&value==='COUNT')step.cfg.metric=''
      if(field==='fn'&&['SUM','AVG'].includes(String(value))&&!step.cfg.metric)
        step.cfg.metric=results[step.inputs[0]]?.fields.find(f=>isNumber(f.type))?.name
    })
  }
  function exportContent(mode:'sql'|'python',only=false) {
    const error=graph.find(n=>results[n.id]?.error)
    if(error&&!only)throw Error('Resolve '+error.label+' before exporting the pipeline.')
    return compile(graph,tables,schemas(results),only?selected:undefined)[mode]
  }
  function openExport(mode:'sql'|'python'){
    if(busy)throw Error('Wait for the current run to finish.')
    const code=exportContent(mode)
    sqlMode=mode;modal.hidden=false
    modal.innerHTML='<section class="dialog" role="dialog" aria-modal="true" aria-label="Export pipeline"><header><strong>Export pipeline</strong>'+button('hide-modal','close','Close export')+'</header><div class="tabs">'+
      button('sql','code','SQL','SQL',mode==='sql'?'active':'')+button('python','code','Python','Python',mode==='python'?'active':'')+'</div><pre>'+esc(code)+'</pre><footer><span>Demo data is embedded. Keep uploaded files beside the script.</span>'+button('copy','copy','Copy code','Copy','secondary')+button('download','download','Download code','Download','primary')+'</footer></section>'
    modal.querySelector('button')?.focus()
  }
  async function clipboard(text:string) {
    try{await navigator.clipboard.writeText(text)}catch{
      const temp=document.createElement('textarea');temp.value=text;app.append(temp);temp.select()
      const ok=document.execCommand('copy');temp.remove()
      if(!ok)throw Error('Clipboard blocked. Select and copy the code manually.')
    }
    notice('Copied to clipboard')
  }
  function reset(empty=false){
    saveHistory();graph=empty?[]:demo();fold=!empty;selected=empty?'':'join';tab='Preview';showConfig=false;results={};rows=[];page=0
    $('#project-title').textContent=empty?'Untitled pipeline':'E-Commerce Revenue Bug Hunt'
    renderGraph();inspect();fit();run()
  }
  async function action(action:string,el:HTMLElement,event:MouseEvent){
    const [name,arg,extra]=action.split(':'),s=active()
    const box=el.getBoundingClientRect()
    switch(name){
      case 'run':run();break
      case 'project':showMenu(button('demo','reset','Load demo','Revenue Bug Hunt')+button('new','plus','New pipeline','New pipeline')+button('upload','upload','Upload dataset','Upload CSV / Parquet')+(graph.some(n=>n.id==='enrich')?button('expand','join','Toggle customer lookup',fold?'Expand customer lookup':'Collapse customer lookup'):''),box.left-120,box.bottom+8);break
      case 'demo':reset();break
      case 'new':reset(true);break
      case 'expand':fold=!fold;if(fold&&['customers','enrich'].includes(selected))selected='join';renderGraph();inspect();fit();break
      case 'add-menu':showMenu('<div class="pop-title">Add a node</div>'+palette()+button('upload','upload','Upload dataset','Upload CSV / Parquet'),box.left,box.bottom+7);break
      case 'add':if(arg==='source'){showMenu('<div class="pop-title">Local sources</div>'+button('upload','upload','Upload dataset','Upload CSV / Parquet')+Object.entries(tables).map(([k,t])=>button('dataset:'+k,'source',t.name,t.name)).join(''),box.left,box.bottom+4)}
        else add(arg as Kind,selected);break
      case 'dataset':add('source','',undefined,arg);break
      case 'upload':case 'replace':replaceId=name==='replace'?selected:'';file.click();break
      case 'undo':undo(false);break
      case 'redo':undo(true);break
      case 'in':scale(zoom*1.18);break
      case 'out':scale(zoom/1.18);break
      case 'normal':scale(1);break
      case 'fit':fit();break
      case 'alert':choose(graph.find(n=>results[n.id]?.alerts.length)?.id||'',false,'Diagnostics');break
      case 'edge':showMenu(button('inspect:'+arg,'preview','Inspect destination','Inspect destination')+button('disconnect:'+arg+':'+extra,'clear','Disconnect wire','Disconnect wire'),event.clientX,event.clientY);break
      case 'disconnect':removeWire(arg,+extra);break
      case 'inspect':choose(arg);break
      case 'node-menu':showMenu(button('config-open','settings','Configure','Configure')+button('visualize','chart','Create chart','Visualize →')+button('rename','edit','Rename','Rename')+button('remove','clear','Delete node','Delete node','delete'),box.left,box.bottom);break
      case 'remove':remove();break
      case 'rename':if(s){const value=prompt('Node name',selfLabel(s))?.trim();if(value)update(()=>{s.label=value.slice(0,80);if(s.kind==='chart')s.cfg.title=s.label})}break
      case 'close':choose('');break
      case 'tab':tab=arg as Tab;inspect();break
      case 'prev':case 'next':await changePage(name==='prev'?-1:1);break
      case 'config':showConfig=!showConfig;inspect();break
      case 'config-open':showConfig=true;inspect();break
      case 'visualize':if(s)add('chart',s.id);break
      case 'fix':if(s)editConfig('dedup',!s.cfg.dedup);break
      case 'plot':editConfig('plot',arg as Plot);break
      case 'save':if(s)await exportChart($('[data-chart="'+s.id+'"]'),arg,selfLabel(s));break
      case 'export':case 'sql':case 'python':openExport(name==='python'?'python':'sql');break
      case 'hide-modal':modal.hidden=true;break
      case 'copy':case 'copy-node':await clipboard(exportContent(name==='copy-node'?'sql':sqlMode,name==='copy-node'));break
      case 'download':download(new Blob([exportContent(sqlMode)],{type:'text/plain;charset=utf-8'}),'flowsql.'+(sqlMode==='sql'?'sql':'py'));break
    }
  }
  async function upload(f:File){
    if(!/\.(parquet|csv)$/i.test(f.name))throw Error('Choose a CSV or Parquet file.')
    if(portable&&/\.parquet$/i.test(f.name))throw Error('Parquet requires the DuckDB-WASM build.')
    if(!f.size||f.size>(portable?12:150)*1024*1024)throw Error('Choose a nonempty file under '+(portable?'12':'150')+' MiB.')
    const key='file_'+(++counter)
    tables[key]={name:f.name,bytes:new Uint8Array(await f.arrayBuffer()),format:/\.csv$/i.test(f.name)?'csv':'parquet'}
    const target=graph.find(n=>n.id===replaceId)
    if(target)update(()=>{target.cfg.dataset=key;target.label=f.name})
    else add('source','',undefined,key)
    replaceId=''
  }
  app.addEventListener('change',event=>{
    const el=event.target as HTMLInputElement
    if(el===file){const f=el.files?.[0];if(f)void upload(f).catch(e=>notice(message(e)));el.value='';return}
    if(el.dataset.cfg)editConfig(el.dataset.cfg,el.type==='checkbox'?el.checked:el.type==='number'?clamp(+el.value||1,1,200):el.value)
  },{signal})
  app.addEventListener('click',event=>{
    const target=event.target as HTMLElement,el=target.closest<HTMLElement>('[data-act]')
    if(target===modal)modal.hidden=true
    if(!target.closest('#popover')||el)pop.hidden=true
    const id=target.closest<HTMLElement>('[data-id]')?.dataset.id
    if(id&&id!==selected&&el)choose(id)
    if(el)void action(el.dataset.act!,el,event).catch(e=>notice(message(e)))
  },{signal})
  app.addEventListener('dblclick',event=>{
    const path=(event.target as Element).closest<SVGElement>('[data-disconnect]')?.dataset.disconnect
    if(path){const [id,i]=path.split(':');removeWire(id,+i)}
  },{signal})
  type Drag={type:'move'|'pan'|'wire'|'resize';sx:number;sy:number;ox:number;oy:number;id:string;start?:Step[];dragged?:boolean}
  let drag:Drag|undefined
  app.addEventListener('pointerdown',e=>{
    if(e.button!==0&&e.button!==1)return
    const el=e.target as HTMLElement
    if(!el.closest('#popover'))pop.hidden=true
    const target=el.closest<HTMLElement>('[data-id]'),id=target?.dataset.id||''
    const port=el.closest<HTMLElement>('[data-port]')
    const base={sx:e.clientX,sy:e.clientY,ox:tx,oy:ty,id}
    if(el.closest('.resizer'))drag={...base,type:'resize',oy:size}
    else if(!stage.contains(el))return
    else if(port?.dataset.port==='out')drag={...base,type:'wire'}
    else if(el.closest('button,input,select,.toolbar,.zoom,.stage-note,[data-disconnect]'))return
    else if(id&&e.button===0){
      if(el.closest('.plot')){choose(id);return}
      const n=graph.find(s=>s.id===id)!
      drag={...base,type:'move',ox:n.x,oy:n.y,start:previous()}
    }else drag={...base,type:'pan'}
    e.preventDefault();app.setPointerCapture(e.pointerId)
  },{signal})
  app.addEventListener('pointermove',e=>{
    if(!drag)return
    const d=drag,dx=e.clientX-d.sx,dy=e.clientY-d.sy
    if(Math.abs(dx)+Math.abs(dy)>3)d.dragged=true
    if(d.type==='resize'){size=clamp(d.oy-dy,175,app.clientHeight-210);panel.style.height=size+'px'}
    if(d.type==='pan'){tx=d.ox+dx;ty=d.oy+dy;transform()}
    if(d.type==='move'&&d.dragged){
      const s=graph.find(n=>n.id===d.id)!
      s.x=d.ox+dx/zoom;s.y=d.oy+dy/zoom
      const n=canvasSteps().find(n=>n.id===d.id)!,card=$('[data-id="'+d.id+'"]')
      card.style.left=n.x+'px';card.style.top=n.y+'px'
      $('#lines').innerHTML=wires(graph,results,fold)
    }
    if(d.type==='wire'){
      const s=canvasSteps().find(n=>n.id===d.id)!
      $('#live-wire').setAttribute('d',spline(anchor(s,'out'),point(e.clientX,e.clientY)))
      stage.classList.add('wiring')
    }
  },{signal})
  function finish(e:PointerEvent){
    if(!drag)return
    const d=drag;drag=undefined;stage.classList.remove('wiring')
    if(app.hasPointerCapture(e.pointerId))app.releasePointerCapture(e.pointerId)
    if(d.type==='wire'){
      $('#live-wire')?.removeAttribute('d')
      const port=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-port="in"]')
      const id=port?.closest<HTMLElement>('[data-id]')?.dataset.id
      if(id)attach(d.id,id,Number(port?.dataset.slot))
      else if(e.type!=='pointercancel')notice('Drag the output onto an input port.')
    }else if(d.type==='move'){
      if(d.dragged)saveHistory(d.start)
      else choose(d.id,graph.find(s=>s.id===d.id)?.kind!=='source')
      status()
    }else if(d.type==='pan'&&!d.dragged)choose('')
  }
  app.addEventListener('pointerup',finish,{signal});app.addEventListener('pointercancel',finish,{signal})
  stage.addEventListener('wheel',e=>{
    if((e.target as HTMLElement).closest('.toolbar'))return
    e.preventDefault();const rect=stage.getBoundingClientRect()
    scale(zoom*Math.exp(-e.deltaY*.0013),e.clientX-rect.left,e.clientY-rect.top)
  },{passive:false,signal})
  app.addEventListener('dragstart',e=>{
    const kind=(e.target as HTMLElement).closest<HTMLElement>('[draggable]')?.dataset.act?.split(':')[1]
    if(kind)e.dataTransfer?.setData('application/x-flowsql',kind)
  },{signal})
  stage.addEventListener('dragover',e=>e.preventDefault(),{signal})
  stage.addEventListener('drop',e=>{
    e.preventDefault()
    const kind=e.dataTransfer?.getData('application/x-flowsql') as Kind,f=e.dataTransfer?.files[0]
    if(f){replaceId='';void upload(f).catch(err=>notice(message(err)))}
    else if(kind&&Object.hasOwn(labels,kind))add(kind,'',point(e.clientX,e.clientY))
  },{signal})
  window.addEventListener('keydown',e=>{
    const el=e.target as HTMLElement
    if(e.key==='Escape'){if(!modal.hidden)modal.hidden=true;else if(!pop.hidden)pop.hidden=true;else choose('');return}
    if(el.matches('input,select,textarea')){if(e.key==='Enter')el.blur();return}
    if(!modal.hidden)return
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();undo(e.shiftKey)}
    else if(e.key==='Delete'&&active())remove()
    else if(e.key==='0')fit()
    else if(e.key==='Enter'&&el.matches('.node'))choose(el.dataset.id!,true)
  },{signal})
  window.addEventListener('resize',()=>{inspect();fit()},{signal})
  renderGraph();inspect();fit();run()
  return ()=>{disposed=true;abort.abort();clearTimeout(timer);clearTimeout(toastTimer);disposers.forEach(fn=>fn());void session?.close()}
}

