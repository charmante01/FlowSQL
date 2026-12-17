import assert from 'node:assert/strict'
import {topological,compile,connect,bodySQL,diagnose,inferAxes,uniqueRight,schemas,resolveChart,quote,safeExpression,plots} from '../src/core.ts'
import {demo,sample} from '../src/demo.ts'
import {executeLocal,csv} from '../src/local.ts'
import {card,wires,visibleSteps} from '../src/canvas.ts'
import {drawer} from '../src/inspector.ts'
import {drawPortable} from '../src/portable-chart.ts'
import {derivePlot} from '../src/view.ts'
import {execFileSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'

const source={id:'a',kind:'source',label:'a',cfg:{dataset:'a'},inputs:[],x:0,y:0}
const other={...source,id:'b',cfg:{dataset:'b'}}
const join={...source,id:'ab',kind:'join',cfg:{mode:'LEFT',left:'id',right:'id'},inputs:['a','b']}
const tiny={a:{name:'a.csv',rows:[{id:1,value:52},{id:2,value:18},{id:3,value:7}]},b:{name:'b.csv',rows:[{id:1,tag:'A'},{id:1,tag:'B'},{id:4,tag:'C'}]}}
const revenue=r=>r.revenue.chartRows.reduce((a,b)=>a+b.revenue,0)
export function install(test){
 test('topological ordering is stable, visits a shared ancestor once',()=>{
  const steps=demo().reverse(),order=topological(steps)
  for(const s of steps)for(const id of s.inputs)assert.ok(order.indexOf(s)>order.findIndex(p=>p.id===id))
  assert.equal(new Set(order.map(s=>s.id)).size,steps.length)
 })
 test('cycle detection rejects edits without mutating the original graph',()=>{
  const steps=demo()
  assert.throws(()=>connect(steps,'revenue','join',0),/Cycle/)
  assert.throws(()=>connect(steps,'join','join',1),/Cycle/)
  assert.equal(steps[4].inputs[0],'enrich')
 })
 test('duplicate IDs, dangling inputs and missing ports are rejected',()=>{
  assert.throws(()=>topological([source,source]),/Duplicate/)
  assert.throws(()=>topological([join]),/Missing input/)
  assert.throws(()=>topological([{...join,inputs:['a','']}]),/Connect/)
 })
 test('fan-out requires duplicate keys and a real output increase',()=>{
  const keys=[{key:'5',extra:28,matches:2}]
  const base={left:100,output:128,kind:'join',keys}
  assert.deepEqual(diagnose(base).map(x=>x.percent),[28])
  for(const change of [{output:100},{left:0},{keys:[]},{kind:'filter'}])assert.equal(diagnose({...base,...change}).length,0)
 })
 test('row loss and left join NULL introduction are distinct signals',()=>{
  assert.equal(diagnose({kind:'filter',left:50,output:20})[0].percent,60)
  assert.deepEqual(diagnose({kind:'join',left:3,output:3,unmatched:2,missing:0,nullFields:['tag']}).map(a=>a.kind),['null'])
 })
 test('axis inference prefers time/category over ID, and a measure over ID',()=>{
  const f=[{name:'order_id',type:'BIGINT'},{name:'category',type:'VARCHAR'},{name:'net',type:'DECIMAL(10,2)'}]
  assert.deepEqual(inferAxes(f),{x:'category',y:'net'})
  assert.equal(inferAxes([...f,{name:'start',type:'DATE'}]).x,'start')
  assert.equal(inferAxes([f[1]]).y,'')
  assert.deepEqual(inferAxes([]),{x:'',y:''})
  assert.equal(resolveChart({limit:9999},f).limit,200)
 })
 test('joins preserve duplicate columns with unique aliases',()=>{
  const f=names=>names.map(name=>({name,type:'INT'}))
  assert.deepEqual(uniqueRight(f(['id','id_right']),f(['id','sku'])).map(f=>f.name),['id_right2','sku'])
 })
 test('SQL escaping and scalar-only derivations',()=>{
  assert.equal(quote('a"b'),'"a""b"')
  assert.equal(safeExpression('coalesce("amount", 0) * 1.12'),'coalesce("amount", 0) * 1.12')
  for(const sql of ['x; drop table x','(SELECT 1)','a,b', 'x --y','read_csv(1)'])assert.throws(()=>safeExpression(sql))
  const filter={...source,kind:'filter',inputs:['a'],cfg:{column:'last name',op:'=',value:"O'Neil"}}
  assert.ok(bodySQL(filter,tiny,{}).includes("O''Neil"))
 })
 test('multi-branch CTE includes both terminals, one per statement',async()=>{
  const nodes=[source,other,join,{...join,id:'filtered',kind:'filter',inputs:['a'],cfg:{column:'value',op:'>',value:'10'}}]
  const {results}=await executeLocal(nodes,tiny)
  const {sql,python}=compile(nodes,tiny,schemas(results))
  assert.equal((sql.match(/WITH "flow_a" AS/g)||[]).length,2)
  assert.match(sql,/LEFT JOIN "flow_b"/)
  assert.match(sql,/SELECT \* FROM "flow_filtered";/)
  assert.equal((sql.match(/"flow_a" AS \(/g)||[]).length,2)
  assert.match(python,/import duckdb/)
  assert.match(python,/con.sql\(query\).show/)
  const queries=JSON.parse(python.split('queries = ')[1].split('\nfor index')[0])
  assert.equal(queries.join('\n\n'),sql)
 })
 test('selected-node code contains ancestors only',async()=>{
  const steps=demo(),tables=sample(),{results}=await executeLocal(steps,tables)
  const sql=compile(steps,tables,schemas(results),'enrich').sql
  assert.ok(sql.includes('flow_customers')&&!sql.includes('flow_discounts'))
 })
 test('Python export parses as Python with quotes, unicode and backslashes',()=>{
  const tables={a:{name:'a',rows:[{s:"O'Neil \\ Québec 🪐\n"}]}}
  const {python}=compile([source],tables,{})
  execFileSync(process.env.PYTHON||(process.platform==='win32'?'python':'python3'),['-c','import ast,sys; ast.parse(sys.stdin.read())'],{input:python})
 })
 test('portable CSV loader handles commas, escaped characters, CRLF and nested newlines',()=>{
  assert.deepEqual(csv('x,y\r\n1,"a,b"\r\n2,"line\n""b"""'),[{x:1,y:'a,b'},{x:2,y:'line\n"b"'}])
  assert.throws(()=>csv('x,x\n1,2'),/unique/)
  assert.throws(()=>csv('x,y\n1'),/field count/)
 })
 test('left, inner, right, full joins and mixed fan-out with dropped keys',async()=>{
  for(const [mode,count]of [['LEFT',4],['INNER',2],['RIGHT',3],['FULL',5]]){
    const step={...join,cfg:{...join.cfg,mode}}
    const {results:r}=await executeLocal([source,other,step],tiny)
    assert.equal(r.ab.count,count)
    if(mode==='LEFT')assert.deepEqual(r.ab.alerts.map(a=>a.kind),['fan','null'])
    if(mode==='RIGHT')assert.equal(r.ab.alerts[0].percent,66.67)
  }
 })
 test('demo correction changes both chart and warnings, not source tables',async()=>{
  const tables=sample(),steps=demo()
  const broken=(await executeLocal(steps,tables)).results
  assert.equal(broken.join.count,1280)
  assert.equal(broken.join.alerts[0].text,'+28% fan-out')
  assert.equal(broken.join.alerts[0].keys.length,5)
  assert.equal(revenue(broken),128000)
  steps[4].cfg.dedup=true
  const fixed=(await executeLocal(steps,tables)).results
  assert.equal(fixed.join.count,1000)
  assert.equal(fixed.join.alerts.length,0)
  assert.equal(revenue(fixed),100000)
  assert.equal(tables.discounts.rows.length,1280)
  const firstBar=result=>{
    const el={querySelector:()=>({})}
    drawPortable(el,result.revenue.chartRows,result.revenue.fields,steps[6].cfg)
    return +el.innerHTML.match(/<rect data-point="0"[^>]*height="([0-9.]+)"/)[1]
  }
  assert.ok(firstBar(fixed)<firstBar(broken)*.85)
  assert.ok(fixed.revenue.chartRows.every(d=>d.revenue<broken.revenue.chartRows.find(b=>b.category===d.category).revenue))
  assert.match(compile(steps,tables,schemas(fixed)).sql,/DISTINCT ON/)
 })
 test('portable engine handles filters, derived column, aggregation and pagination',async()=>{
  const step=(kind,id,input,cfg)=>({...source,kind,id,inputs:[input],cfg})
  const steps=[source,step('derive','tax','a',{alias:'gross',expr:'value * 2 + 1'}),step('filter','ok','tax',{column:'gross',op:'>',value:'15'}),step('aggregate','sum','ok',{metric:'gross',fn:'SUM',alias:'total'})]
  const session=await executeLocal(steps,tiny)
  assert.equal(session.results.sum.rows[0].total,142)
  assert.equal(session.results.ok.alerts[0].percent,33.33)
  assert.deepEqual(await session.page('a',1,1),[{id:2,value:18}])
 })
 test('SQL compiled transformation stages execute independently against SQLite compatible fixtures',async()=>{
  const graph=demo(),tables=sample(),{results}=await executeLocal(graph,tables)
  const cols=schemas(results),db=new DatabaseSync(':memory:')
  try{
    for(const [name,t]of Object.entries(tables)){
      const fields=Object.keys(t.rows[0])
      db.exec('CREATE TABLE '+quote('input_'+name)+' ('+fields.map(quote).join(',')+')')
      const stmt=db.prepare('INSERT INTO '+quote('input_'+name)+' VALUES ('+fields.map(()=>'?').join(',')+')')
      for(const row of t.rows)stmt.run(...Object.values(row))
    }
    for(const node of topological(graph))db.exec('CREATE TEMP TABLE '+quote('flow_'+node.id)+' AS '+bodySQL(node,tables,cols))
    assert.equal(db.prepare('SELECT count(*) n FROM flow_join').get().n,1280)
    assert.equal(db.prepare('SELECT sum(revenue) n FROM flow_revenue').get().n,128000)
  }finally{db.close()}
 })
 test('all six chart types generate actual SVG marks and tooltips data',()=>{
  const rows=[{name:'A',price:5},{name:'B',price:7}],fields=[{name:'name',type:'VARCHAR'},{name:'price',type:'DOUBLE'}]
  for(const plot of plots){
    const el={querySelector:()=>({})}
    drawPortable(el,rows,fields,{plot})
    assert.match(el.innerHTML,/<svg/)
    assert.match(el.innerHTML,/data-point="1"/)
    assert.equal(derivePlot(rows,fields,{plot}).points[1].value,7)
  }
 })
 test('inspector, canvas and fan-out warning markup use live values and escape input',async()=>{
  const steps=demo(),tables=sample(),{results:r}=await executeLocal(steps,tables)
  assert.equal(visibleSteps(steps,true).length,5)
  assert.equal(visibleSteps(steps,false).length,7)
  assert.match(wires(steps,r,true),/\+28% fan-out/)
  assert.match(drawer(steps[4],steps,tables,r,'Diagnostics',0,[],true),/Top offending keys/)
  assert.match(drawer(steps[4],steps,tables,r,'Preview',0,r.join.rows,false),/promo_code/)
  assert.ok(!card({...steps[0],label:'<script>alert(1)</script>'},'',r,false).includes('<script>'))
 })
}
