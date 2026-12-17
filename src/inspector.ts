import {aggs,compile,isNumber,joins,opList,resolveChart,schemas,selfLabel} from './core.ts'
import type {Step,Results,Row,Tables,Column,Result} from './core.ts'
import {button,icon,initials,number,esc,opts,switcher,distribution,renderDataRow} from './view.ts'
const select=(label:string,field:string,options:string)=>'<label><span>'+esc(label)+'</span><select data-cfg="'+field+'" aria-label="'+esc(label)+'">'+options+'</select></label>'
const input=(label:string,field:string,value:unknown,type='text',extra='')=>'<label class="'+(field==='expr'?'wide':'')+'"><span>'+esc(label)+'</span><input aria-label="'+esc(label)+'" data-cfg="'+field+'" type="'+type+'" value="'+esc(value)+'" '+extra+' /></label>'
export function configure(s:Step,results:Results,tables:Tables) {
  const c=s.cfg,fields=results[s.inputs[0]]?.fields||[], cols=fields.map(f=>f.name)
  const nums=fields.filter(f=>isNumber(f.type)).map(f=>f.name)
  const other=(results[s.inputs[1]]?.fields||[]).map(f=>f.name)
  let body=''
  switch(s.kind){
    case 'source':
      body=select('Dataset','dataset','<option value="">Select dataset…</option>'+Object.keys(tables).map(key=>'<option value="'+esc(key)+'" '+(c.dataset===key?'selected':'')+'>'+esc(tables[key].name)+'</option>').join(''))+button('replace','upload','Change file','Upload file','secondary');break
    case 'filter':
      body=select('Column','column',opts(cols,c.column,'Choose…'))+select('Operator','op',opts(opList,c.op))+(c.op?.startsWith('IS ')?'':input('Value','value',c.value));break
    case 'join':
      body=select('Join type','mode',opts(joins,c.mode))+select('Left key','left',opts(cols,c.left,'Choose…'))+select('Right key','right',opts(other,c.right,'Choose…'))+
        '<label class="check"><input type="checkbox" data-cfg="dedup" '+(c.dedup?'checked':'')+' />Deduplicate right keys</label>';break
    case 'aggregate':
      body=select('Group by','group',opts(cols,c.group,'All rows'))+select('Function','fn',opts(aggs,c.fn))+select('Metric','metric',opts(['AVG','SUM'].includes(c.fn||'SUM')?nums:cols,c.metric,c.fn==='COUNT'?'* (all rows)':'Choose…'))+input('Output name','alias',c.alias);break
    case 'derive':body=input('Column name','alias',c.alias)+input('SQL expression','expr',c.expr,'text','placeholder="amount * 1.2"');break
    case 'chart':{
      const p=resolveChart(c,fields)
      body=switcher(c)+input('Chart title','title',c.title)+select('X-axis','x',opts(cols,p.x))+select('Y-axis','y',opts(nums,p.y,'Numeric…'))+
        select('Color by','color',opts(cols,p.color,'None'))+select('Sort Y','order',opts(['DESC','ASC'],p.order))+input('Top N','limit',p.limit,'number','min="1" max="200"')+
        button('save:png','download','Download chart PNG','PNG','secondary')+button('save:svg','download','Download chart SVG','SVG','secondary')
      break
    }
  }
  return '<div class="config">'+body+'</div>'
}
export function banner(s:Step,r:Result|undefined,results:Results) {
  if(!r)return ''
  if(r.error)return '<div class="banner error">'+icon('warning',18)+'<span>'+esc(r.error)+'</span></div>'
  const fan=r.alerts.find(a=>a.kind==='fan')
  if(fan){
    const name=s.id==='join'&&s.inputs[1]==='discounts'?'discounts.':''
    const problem=s.id==='join'&&name&&s.cfg.right==='order_id'?' Revenue may be overstated.':''
    return '<div class="banner">'+icon('warning',19)+'<strong>Join fan-out +'+fan.percent+'%</strong><span>Duplicate keys in <code>'+esc(name+s.cfg.right)+'</code> increased rows from '+number(results[s.inputs[0]].count)+' to '+number(r.count)+'.'+problem+'</span>'+button('fix','flash','Deduplicate right keys','Deduplicate','fix')+'</div>'
  }
  if(r.alerts.length)return '<div class="banner">'+icon('warning',18)+'<strong>'+esc(r.alerts[0].text)+'</strong><span>'+esc(r.alerts[0].details)+'</span></div>'
  if(s.kind==='join'&&s.cfg.dedup)return '<div class="banner solved">'+icon('check',18)+'<strong>Right keys deduplicated</strong><span>One row per right key, using all columns for ordering. Confirm this matches your business rules.</span>'+button('fix','undo','Restore duplicates','Restore')+'</div>'
  return ''
}
export function report(r:Result) {
  const alerts=r.alerts.map(a=>'<section class="detail"><h4>'+icon('warning')+esc(a.text)+'</h4><p>'+esc(a.details)+'</p>'+
    (a.keys?.length?'<h5>Top offending keys</h5><table><thead><tr><th>Key</th><th>Right matches</th><th>Extra rows</th></tr></thead><tbody>'+a.keys.map(k=>'<tr><td>'+esc(k.key)+'</td><td>'+k.matches+'</td><td>+'+k.extra+'</td></tr>').join('')+'</tbody></table>':'')+'</section>').join('')
  const profiles=r.fields.map(f=>'<section class="profile"><div><b>'+esc(f.name)+'</b><small>'+esc(f.type)+'</small></div>'+distribution(f)+'<span>'+number(f.distinct)+' distinct</span><span>'+number(f.nulls*100/(r.count||1))+'% NULL</span></section>').join('')
  return '<div class="diagnostics"><div>'+(alerts||'<div class="empty">'+icon('check')+'No cardinality or NULL alerts.</div>')+'</div><div class="profiles">'+profiles+'</div></div>'
}
export function preview(r:Result,rows:Row[],page:number,pageSize:number) {
  const ordered=[...r.fields].sort((a,b)=>{
    const order=['order_id','category','amount','promo_code']
    const score=(name:string)=>order.includes(name)?order.indexOf(name):5
    return score(a.name)-score(b.name)
  })
  return '<div class="table-wrap"><table class="preview-table"><thead><tr><th class="index">#</th>'+
    ordered.map(f=>'<th><div><b>'+esc(f.name)+'</b><small>'+esc(f.type)+'</small></div><div class="meta">'+distribution(f)+'<span>'+number(f.nulls*100/(r.count||1))+'% NULL · '+number(f.distinct)+' unique</span></div></th>').join('')+
    '</tr></thead><tbody>'+rows.map((row,i)=>renderDataRow(row,ordered,page*pageSize+i+1)).join('')+
    '</tbody></table>'+(!r.count?'<div class="empty">No rows match this step.</div>':'')+'</div>'+
    '<div class="paging"><span>'+number(r.count?page*pageSize+1:0)+'–'+number(Math.min(r.count,(page+1)*pageSize))+' of '+number(r.count)+' rows</span><div>'+button('prev','left','Previous page')+'<span>Page '+(page+1)+' / '+Math.max(1,Math.ceil(r.count/pageSize))+'</span>'+button('next','right','Next page')+'</div></div>'
}
export type Tab='Preview'|'Diagnostics'|'Compiled SQL'
export function drawer(s:Step,steps:Step[],tables:Tables,results:Results,tab:Tab,page:number,rows:Row[],showConfig:boolean) {
  const r=results[s.id], tabs:Tab[]=['Preview','Diagnostics','Compiled SQL']
  let content=''
  if(!r)content='<div class="empty">Running pipeline…</div>'
  else if(r.error)content='<div class="empty">Check this node’s columns, expression or input ports.</div>'
  else if(tab==='Diagnostics')content=report(r)
  else if(tab==='Compiled SQL'){
    try{content='<div class="code-pane">'+button('copy-node','copy','Copy compiled SQL','Copy')+'<pre>'+esc(compile(steps,tables,schemas(results),s.id).sql)+'</pre></div>'}
    catch(e){content='<div class="empty">'+esc(e)+'</div>'}
  }else content=preview(r,rows,page,20)
  return '<div class="resizer" title="Drag to resize inspector"></div><div class="drawer-head">'+
    '<div class="drawer-title">'+initials(s)+'<b>'+esc(selfLabel(s))+'</b></div><div class="tabs">'+
    tabs.map((name,i)=>button('tab:'+name,['preview','warning','code'][i],name,name,tab===name?'active':'')).join('')+
    '</div><div class="drawer-actions">'+button('config','settings','Configure node','Configure',showConfig?'active':'')+
    (s.kind!=='chart'?button('visualize','chart','Create connected chart','Visualize →'):'')+button('close','close','Close inspector')+'</div></div>'+
    banner(s,r,results)+(showConfig?configure(s,results,tables):'')+'<div class="drawer-body">'+content+'</div>'
}

