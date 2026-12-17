import * as duckdb from '@duckdb/duckdb-wasm'
import wasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'
import workerUrl from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'
import {histogram,bodySQL,diagnose,errorResult,isNumber,literal,quote,relation,schemas,sourceSQL,topological,uniqueRight} from './core.ts'
import type {Column,Execution,Profile,Results,Row,Scalar,SourceData,Step} from './core.ts'

let instance:Promise<duckdb.AsyncDuckDB>|undefined
async function start() {
  const worker=new Worker(workerUrl)
  const db=new duckdb.AsyncDuckDB(new duckdb.VoidLogger(),worker)
  try {
    await db.instantiate(wasm)
    await db.open({query:{castBigIntToDouble:true,castDecimalToDouble:true}})
    return db
  } catch(e){worker.terminate();instance=undefined;throw e}
}
function cell(value:unknown):Scalar {
  if(value==null)return null
  if(typeof value==='number'||typeof value==='boolean'||typeof value==='string')return value
  return String(value)
}
type Query=(sql:string)=>Promise<Row[]>
const num=(value:Scalar|undefined)=>Number(value??0)
function displayCols(fields:Column[]) {
  return fields.map(f=>{
    const n=quote(f.name)
    return isNumber(f.type)||f.type==='BOOLEAN'?n:'CAST('+n+' AS VARCHAR) AS '+n
  }).join(', ')
}
async function profile(query:Query,table:string,fields:Column[]) {
  // All exact summaries in one aggregate scan. A bounded sample drives the tiny distribution shapes.
  const stats=['count(*) AS n',...fields.flatMap((f,i)=>[
    'count(*) - count('+quote(f.name)+') AS n'+i,
    'count(DISTINCT '+quote(f.name)+') AS d'+i])]
  const [totals]=await query('SELECT '+stats.join(', ')+' FROM '+table)
  const rows=await query('SELECT '+displayCols(fields)+' FROM '+table+' LIMIT 512')
  const columns:Profile[]=fields.map((f,i)=>({...f,nulls:num(totals['n'+i]),distinct:num(totals['d'+i]),bins:histogram(rows,f)}))
  return {fields:columns,count:num(totals.n),rows:rows.slice(0,20)}
}
async function diagnostics(s:Step,res:Results,q:Query) {
  const [l,r]=s.inputs, left=res[l]?.count||0, output=res[s.id].count
  if(s.kind!=='join')return diagnose({left,output,kind:s.kind})
  const a=relation(l),b=relation(r),lk=quote(s.cfg.left!),rk=quote(s.cfg.right!)
  const mode=s.cfg.mode||'LEFT'
  const unmatched=num((await q('SELECT count(*) AS n FROM '+a+' l ANTI JOIN '+b+' r ON l.'+lk+'=r.'+rk))[0].n)
  const duplicates=output>left&&!s.cfg.dedup?await q(
    'WITH lhs AS (SELECT '+lk+' AS k, count(*) AS n FROM '+a+' GROUP BY 1), '+
    'rhs AS (SELECT '+rk+' AS k, count(*) AS n FROM '+b+' GROUP BY 1 HAVING count(*)>1) '+
    'SELECT CAST(lhs.k AS VARCHAR) AS offending, rhs.n AS copies, lhs.n*(rhs.n-1) AS excess '+
    'FROM lhs JOIN rhs ON lhs.k=rhs.k ORDER BY excess DESC, offending LIMIT 5'):[]
  const keys=duplicates.map(row=>({key:String(row.offending),matches:num(row.copies),extra:num(row.excess)}))
  return diagnose({kind:'join',left,output,missing:['INNER','RIGHT'].includes(mode)?unmatched:0,keys,
    unmatched:mode==='LEFT'?unmatched:0,nullFields:uniqueRight(res[l].fields,res[r].fields).map(f=>f.name)})
}
export const executeDuck:Execution=async(steps,tables)=>{
  const db=await(instance??=start()), con=await db.connect(), uploaded:string[]=[]
  const q:Query=async sql=>{
    const result=await con.query(sql)
    return result.toArray().map(raw=>Object.fromEntries(result.schema.fields.map(f=>[f.name,cell(raw[f.name])])))
  }
  const close=async()=>{
    await con.close()
    for(const id of uploaded)await db.dropFile(id)
  }
  const results:Results={}, loaded=new Set<string>()
  const page=async(id:string,offset:number,size:number)=>{
    const cols=displayCols(results[id].fields)
    return q('SELECT '+cols+' FROM '+relation(id)+' LIMIT '+Math.floor(size)+' OFFSET '+Math.floor(offset))
  }
  async function register(key:string,data:SourceData) {
    if(loaded.has(key))return
    let sql:string
    if(data.bytes){
      const name='flowsql_'+crypto.randomUUID()+'.'+data.format
      await db.registerFileBuffer(name,data.bytes.slice())
      uploaded.push(name)
      sql='SELECT * FROM '+(data.format==='parquet'?'read_parquet':'read_csv_auto')+'('+literal(name)+')'
    }else sql=sourceSQL(data)
    await q('CREATE TEMP TABLE '+quote('input_'+key)+' AS '+sql)
    loaded.add(key)
  }
  try {
    await q("SET autoinstall_known_extensions=false")
    for(const s of topological(steps,false)){
      try{
        if(s.inputs.some(id=>results[id]?.error))throw Error('Resolve the upstream node first.')
        if(s.kind==='source'&&s.cfg.dataset&&tables[s.cfg.dataset])await register(s.cfg.dataset,tables[s.cfg.dataset])
        const sql=bodySQL(s,tables,schemas(results))
        const table=relation(s.id)
        await q('CREATE TEMP TABLE '+table+' AS '+sql)
        const fields=(await q('DESCRIBE '+table)).map(f=>({name:String(f.column_name),type:String(f.column_type)}))
        const info=await profile(q,table,fields)
        results[s.id]={...info,alerts:[]}
        results[s.id].alerts=await diagnostics(s,results,q)
        if(s.kind==='chart')results[s.id].chartRows=await page(s.id,0,200)
      }catch(e){results[s.id]=errorResult(e instanceof Error?e.message:String(e))}
    }
    return {results,page,close}
  } catch(e){await close();throw e}
}

