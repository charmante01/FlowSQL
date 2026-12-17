/** Pure graph, SQL and diagnostic semantics. No browser or database dependencies. */
export type Kind = 'source' | 'filter' | 'join' | 'aggregate' | 'derive' | 'chart'
export type Plot = 'bar' | 'horizontal' | 'line' | 'area' | 'scatter' | 'donut'
export type Scalar = string | number | boolean | null
export type Row = Record<string, Scalar>
export type Column = {name: string; type: string}
export type Profile = Column & {nulls:number; distinct:number; bins:number[]}
export type SourceData = {name:string; rows?:Row[]; bytes?:Uint8Array; format?:'csv'|'parquet'; fields?:string[]}
export type Config = {
  dataset?:string; column?:string; op?:string; value?:string
  left?:string; right?:string; mode?:string; dedup?:boolean
  group?:string; metric?:string; fn?:string; alias?:string; expr?:string
  x?:string; y?:string; color?:string; order?:string; limit?:number; scaleMax?:number; title?:string; plot?:Plot
}
export type Step = {id:string; kind:Kind; label:string; x:number; y:number; inputs:string[]; cfg:Config}
export type Tables = Record<string,SourceData>
export type Duplicate = {key:string; matches:number; extra:number}
export type Alert = {kind:'fan'|'drop'|'null'; text:string; percent:number; details:string; keys?:Duplicate[]}
export type Result = {count:number; rows:Row[]; fields:Profile[]; alerts:Alert[]; error?:string; chartRows?:Row[]}
export type Results = Record<string,Result>
export type Session = {results:Results; page:(id:string,offset:number,size:number)=>Promise<Row[]>; close:()=>Promise<void>}
export type Execution = (steps:Step[],tables:Tables)=>Promise<Session>
export const opList = ['=','!=','>','>=','<','<=','contains','IS NULL','IS NOT NULL']
export const joins = ['INNER','LEFT','RIGHT','FULL']
export const aggs = ['SUM','AVG','COUNT','MIN','MAX']
export const plots:Plot[] = ['bar','horizontal','line','area','scatter','donut']
export const isNumber = (type:string) => /INT|FLOAT|DECIMAL|DOUBLE|REAL|NUMERIC|HUGE/i.test(type)
export const isDate = (type:string) => /DATE|TIMESTAMP|TIME/i.test(type)
export const quote = (name:string) => '"' + name.replaceAll('"','""') + '"'
export const literal = (s:string) => "'" + s.replaceAll("'","''") + "'"
export const relation = (id:string) => quote('flow_' + id)
export const need = (kind:Kind) => kind==='source'?0:kind==='join'?2:1
export const rounded = (n:number) => Math.round(n*100)/100
export const selfLabel = (s:Step) => s.kind==='chart' ? (s.cfg.title || s.label) : s.label
export function topological(steps:Step[], strict=true) {
  const lookup = new Map(steps.map(s=>[s.id,s]))
  if(lookup.size!==steps.length) throw Error('Duplicate node ID')
  const order:Step[] = [], active = new Set<string>(), done = new Set<string>()
  function visit(id:string) {
    if(done.has(id)) return
    if(active.has(id)) throw Error('Cycle detected. Connect downstream nodes only.')
    const step=lookup.get(id)
    if(!step) throw Error('Missing input: ' + id)
    if(strict && !ready(step)) throw Error('Connect all inputs on ' + step.label)
    active.add(id)
    for(const source of step.inputs) if(source) visit(source)
    active.delete(id); done.add(id); order.push(step)
  }
  for(const s of steps) visit(s.id)
  return order
}
export function ready(s:Step) {
  return s.inputs.length===need(s.kind) && s.inputs.every(Boolean)
}
export function connect(steps:Step[],source:string,target:string,port:number) {
  const next=steps.map(s=>{
    if(s.id!==target) return s
    if(port<0||port>=need(s.kind)) throw Error('Not an input port')
    const inputs=Array.from({length:need(s.kind)},(_,i)=>i===port?source:s.inputs[i]||'')
    return {...s, inputs}
  })
  if(!next.some(s=>s.id===target)) throw Error('Missing target')
  topological(next,false)
  return next
}
export function inferAxes(fields:Column[]) {
  const nonId=(f:Column)=>!/(^id$|_id$|^id_)/i.test(f.name)
  const y=fields.find(f=>isNumber(f.type)&&nonId(f))||fields.find(f=>isNumber(f.type))
  const x=fields.find(f=>isDate(f.type))||fields.find(f=>!isNumber(f.type)&&nonId(f))||
    fields.find(f=>f!==y)||fields[0]
  return {x:x?.name||'',y:y?.name||''}
}
export function resolveChart(c:Config,fields:Column[]) {
  const defaults=inferAxes(fields)
  const x=fields.some(f=>f.name===c.x)?c.x!:defaults.x
  const y=fields.some(f=>f.name===c.y&&isNumber(f.type))?c.y!:defaults.y
  const color=fields.some(f=>f.name===c.color)?c.color!:''
  return {x,y,color,limit:Math.max(1,Math.min(200,Math.floor(c.limit||12))),order:c.order==='ASC'?'ASC':'DESC',plot:c.plot||'bar'}
}
function textValue(value:Scalar) {
  if(value==null)return 'NULL'
  if(typeof value==='number'){
    if(!Number.isFinite(value))throw Error('Non-finite number in input')
    return String(value)
  }
  if(typeof value==='boolean')return value?'TRUE':'FALSE'
  return literal(value)
}
export function sourceSQL(data:SourceData,inline=true,key='') {
  if(!data) throw Error('Choose a source file or demo dataset.')
  if(!inline) return 'SELECT * FROM '+quote('input_'+key)
  if(data.bytes || !data.rows) {
    const reader=data.format==='parquet'?'read_parquet':'read_csv_auto'
    return 'SELECT * FROM '+reader+'('+literal(data.name)+')'
  }
  const names=data.fields||Object.keys(data.rows[0]||{})
  if(!data.rows.length||!names.length)throw Error('No sample rows')
  return 'SELECT * FROM (VALUES\n    '+data.rows.map(r=>'('+names.map(n=>textValue(r[n])).join(', ')+')').join(',\n    ')+'\n  ) AS data('+names.map(quote).join(', ')+')'
}
export function safeExpression(sql='') {
  // A scalar-only field, not a script console. Reject queries, table functions, comments and statement separators.
  const text=sql.trim(), code=text.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g,'0')
  if(!text||text.length>2048||/['";]|--|\/\*|\*\/|[{}]|\b(from|select|union|with|copy|load|attach|call|pragma|set|insert|delete|drop|update|alter|install|create|export|import|execute|query|current_setting|nextval|setseed|glob|read_\w+|write_\w+|http\w*)\b/i.test(code))
    throw Error('Enter one scalar SQL expression, without scripts or subqueries.')
  let depth=0
  for(const ch of code){
    if(ch==='(')depth++
    if(ch===')')depth--
    if(depth<0||(ch===','&&depth===0))throw Error('Expected one scalar expression')
  }
  if(depth!==0)throw Error('Unbalanced parentheses')
  return text
}
export function required(s?:string) {if(!s)throw Error('Choose the required columns.');return s}
export function aggregateName(c:Config) {return c.alias?.trim()||((c.fn||'SUM').toLowerCase()+'_'+(c.metric||'rows'))}
export function uniqueRight(left:Column[],right:Column[]) {
  const used=new Set(left.map(f=>f.name.toLowerCase()))
  return right.map(f=>{
    let name=f.name, i=0
    while(used.has(name.toLowerCase()))name=f.name+'_right'+(++i>1?i:'')
    used.add(name.toLowerCase());return {...f,name}
  })
}
export function dedupSQL(table:string,key:string) {
  // Pick deterministically by all fields, rather than relying on scan order.
  return '(SELECT DISTINCT ON ('+quote(key)+') * FROM (SELECT * FROM '+table+' ORDER BY ALL) AS sorted_keys)'
}
export function bodySQL(s:Step,tables:Tables,schema:Record<string,Column[]>,inline=false) {
  if(!ready(s))throw Error('Connect '+need(s.kind)+' input(s) to '+s.label)
  const c=s.cfg, [l,r]=s.inputs, a=relation(l), b=relation(r)
  const left=schema[l]||[], right=schema[r]||[]
  switch(s.kind){
    case 'source': return sourceSQL(tables[required(c.dataset)],inline,c.dataset)
    case 'filter': {
      const col=quote(required(c.column)), op=required(c.op)
      if(!opList.includes(op))throw Error('Unknown comparison')
      const val=literal(c.value||'')
      const condition=op==='contains'?'contains(CAST('+col+' AS VARCHAR), '+val+')':col+' '+op+(op.startsWith('IS ')?'':' '+val)
      return 'SELECT * FROM '+a+'\nWHERE '+condition
    }
    case 'join': {
      const mode=c.mode||'LEFT'
      if(!joins.includes(mode))throw Error('Unknown join mode')
      const lk=quote(required(c.left)), rk=quote(required(c.right))
      const renamed=uniqueRight(left,right)
      const cols=right.length?right.map((f,i)=>'r.'+quote(f.name)+' AS '+quote(renamed[i].name)).join(', '):'r.*'
      const source=c.dedup?dedupSQL(b,c.right!):b
      return 'SELECT l.*, '+cols+'\nFROM '+a+' AS l\n'+mode+' JOIN '+source+' AS r ON l.'+lk+' = r.'+rk
    }
    case 'aggregate': {
      const fn=c.fn||'SUM'
      if(!aggs.includes(fn))throw Error('Unknown metric')
      const key=c.group?quote(c.group):'', value=fn==='COUNT'&&!c.metric?'*':quote(required(c.metric))
      return 'SELECT '+(key?key+', ':'')+fn+'('+value+') AS '+quote(aggregateName(c))+'\nFROM '+a+(key?'\nGROUP BY '+key:'')
    }
    case 'derive': return 'SELECT *, ('+safeExpression(c.expr)+') AS '+quote(required(c.alias?.trim()))+'\nFROM '+a
    case 'chart': {
      const chart=resolveChart(c,left)
      return 'SELECT * FROM '+a+(chart.y?'\nORDER BY '+quote(chart.y)+' '+chart.order+' NULLS LAST'+(chart.x?', '+quote(chart.x):''):'')+'\nLIMIT '+chart.limit
    }
  }
}
export function compile(steps:Step[],tables:Tables,schema:Record<string,Column[]>,target?:string) {
  const sorted=topological(steps,false)
  const wanted=new Set<string>()
  function include(id:string) {
    if(wanted.has(id))return
    const step=steps.find(s=>s.id===id)
    if(!step)throw Error('Missing output')
    wanted.add(id)
    step.inputs.filter(Boolean).forEach(include)
  }
  if(target)include(target)
  const nodes=target?sorted.filter(s=>wanted.has(s.id)):sorted
  if(!nodes.length)throw Error('Add a source to start.')
  const ctes=nodes.map(s=>relation(s.id)+' AS (\n  '+bodySQL(s,tables,schema,true).replaceAll('\n','\n  ')+'\n)')
  const used=new Set(nodes.flatMap(s=>s.inputs))
  const outputs=nodes.filter(s=>!used.has(s.id))
  const names=new Set<string>()
  for(const s of nodes)if(s.kind==='source'&&tables[s.cfg.dataset!]?.bytes){
    const name=tables[s.cfg.dataset!].name
    if(name.includes('/')||name.includes('\\')||name.includes(':')||/[*?[\]]/.test(name))throw Error('Use plain local filenames without glob syntax.')
    const key=nodes.find(n=>n.kind==='source'&&tables[n.cfg.dataset!]?.name===name)!.cfg.dataset
    if(names.has(name)&&key!==s.cfg.dataset)throw Error('Use distinct filenames for different uploaded files.')
    names.add(name)
  }
  const header=names.size?'-- Place these files next to this script: '+Array.from(names).join(', ').replace(/[\r\n]/g,' ')+'\n':''
  // One query per terminal branch, with the complete graph represented by the CTE list.
  const queries=outputs.map(s=>'WITH '+ctes.join(',\n')+'\nSELECT * FROM '+relation(s.id)+';')
  const sql=header+queries.join('\n\n')
  const python='# pip install duckdb\n# Run from the folder containing your local source files.\nimport duckdb\n\ncon = duckdb.connect(":memory:")\nqueries = '+JSON.stringify(queries,null,2)+'\nfor index, query in enumerate(queries, 1):\n    print(f"Output {index}")\n    con.sql(query).show()\ncon.close()\n'
  return {sql,python}
}
export function diagnose(args:{left:number;output:number;kind:Kind;missing?:number;unmatched?:number;keys?:Duplicate[];nullFields?:string[]}) {
  const {left,output,kind,keys=[],nullFields=[]}=args
  const alerts:Alert[]=[]
  if(!left)return alerts
  if(kind==='join'&&output>left&&keys.length){
    const percent=rounded((output-left)*100/left)
    alerts.push({kind:'fan',percent,text:'+'+percent+'% fan-out',keys,
      details:'Duplicate keys expanded '+left.toLocaleString('en-US')+' left rows to '+output.toLocaleString('en-US')+'. Aggregates can count the same order more than once.'})
  }
  const lost=args.missing??Math.max(0,left-output)
  if((kind==='join'||kind==='filter')&&lost){
    const percent=rounded(lost*100/left)
    alerts.push({kind:'drop',percent,text:percent+'% row drop',details:lost+' of '+left+' input rows did not survive this '+kind+'.'})
  }
  if(kind==='join'&&nullFields.length&&args.unmatched){
    const percent=rounded(args.unmatched*100/left)
    alerts.push({kind:'null',percent,text:'NULL spike · '+percent+'%',details:args.unmatched+' unmatched left rows introduced NULL values in '+nullFields.join(', ')+'.'})
  }
  return alerts
}
export const errorResult=(message:string):Result=>({rows:[],count:0,fields:[],alerts:[],error:message})
export function schemas(results:Results){return Object.fromEntries(Object.entries(results).map(([id,r])=>[id,r.fields]))}

export function histogram(rows:Row[],f:Column) {
  const vals=rows.map(r=>r[f.name]).filter(v=>v!=null)
  const bins=Array<number>(12).fill(0)
  if(isNumber(f.type)&&vals.length){
    const ns=vals.map(Number).filter(Number.isFinite),min=Math.min(...ns),max=Math.max(...ns)
    for(const v of ns)bins[Math.min(11,Math.floor(12*(v-min)/(max-min||1)))]++
  }else{
    const map=new Map<Scalar,number>()
    for(const v of vals)map.set(v,(map.get(v)||0)+1)
    Array.from(map.values()).sort((a,b)=>b-a).slice(0,12).forEach((n,i)=>{bins[i]=n})
  }
  return bins
}
