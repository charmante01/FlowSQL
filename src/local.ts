/** Optional, separate, dependency-free interactive edition. Never used as a silent DuckDB fallback. */
import {aggregateName,bodySQL,diagnose,errorResult,histogram,isNumber,resolveChart,schemas,topological,uniqueRight} from './core.ts'
import type {Column,Config,Execution,Results,Row,Scalar,Step} from './core.ts'
function convert(value:string):Scalar {
  if(value==='')return null
  if(/^-?(0|[1-9]\d*)(\.\d+)?$/.test(value)&&Number.isFinite(+value)&&Math.abs(+value)<Number.MAX_SAFE_INTEGER)return +value
  return value
}
export function csv(text:string) {
  const records:string[][]=[]
  let row:string[]=[],value='',quoted=false
  const push=()=>{row.push(value);value=''}
  const end=()=>{push();if(row.length>1||row[0])records.push(row);row=[]}
  text=text.replace(/^\uFEFF/,'')
  for(let i=0;i<text.length;i++){
    const ch=text[i]
    if(ch==='"'){
      if(quoted&&text[i+1]==='"'){value+='"';i++}else quoted=!quoted
    } else if(!quoted&&ch===',')push()
    else if(!quoted&&(ch==='\n'||ch==='\r')){end();if(ch==='\r'&&text[i+1]==='\n')i++}
    else value+=ch
  }
  if(quoted)throw Error('Unclosed CSV quote')
  if(value||row.length)end()
  const names=records.shift()||[]
  if(!names.length||new Set(names).size!==names.length||names.some(n=>!n))throw Error('Expected a header with unique column names')
  if(records.length>50000)throw Error('Use the DuckDB build for CSV files over 50,000 rows.')
  return records.map((record,i)=>{
    if(record.length!==names.length)throw Error('CSV field count differs on row '+(i+2))
    return Object.fromEntries(names.map((n,j)=>[n,convert(record[j])]))
  })
}
function describe(rows:Row[],fallback:Column[]=[]):Column[]{
  if(!rows.length)return fallback
  return Object.keys(rows[0]).map(name=>{
    const values=rows.map(r=>r[name]).filter(v=>v!=null)
    return {name,type:values.length&&values.every(v=>typeof v==='number')?(values.every(Number.isInteger)?'BIGINT':'DOUBLE'):
      values.length&&values.every(v=>/^\d{4}-\d{2}-\d{2}/.test(String(v)))?'DATE':'VARCHAR'}
  })
}
function compare(a:Scalar,b:Scalar) {
  return typeof a==='number'&&typeof b==='number'?a-b:String(a).localeCompare(String(b))
}
function condition(r:Row,c:Config){
  const x=r[c.column!],v=typeof x==='number'?Number(c.value):c.value||''
  if(c.op==='IS NULL')return x==null
  if(c.op==='IS NOT NULL')return x!=null
  if(x==null)return false
  if(typeof v==='number'&&!Number.isFinite(v))throw Error('Expected a number')
  const d=compare(x,v)
  switch(c.op){case '=':return d===0;case '!=':return d!==0;case '>':return d>0;case '>=':return d>=0;case '<':return d<0;case '<=':return d<=0;default:return String(x).includes(String(v))}
}
// Scalar arithmetic only, purposefully not JavaScript eval.
function arithmetic(text:string,r:Row) {
  const input=text.match(/\d+(?:\.\d+)?|[A-Za-z_][A-Za-z_0-9]*|"[^"]+"|[-+*/()]|[^\s]/g)||[]
  let i=0
  function atom():number{
    const token=input[i++]||''
    if(token==='('){const n=sum();if(input[i++]!==')')throw Error('Expected )');return n}
    if(token==='-')return -atom()
    if(/^\d/.test(token))return Number(token)
    const name=token.replace(/^"|"$/g,'')
    if(!Object.hasOwn(r,name))throw Error('Preview supports arithmetic only. Use DuckDB for full SQL.')
    return r[name]==null?NaN:Number(r[name])
  }
  function product(){let n=atom();while(input[i]==='*'||input[i]==='/')n=input[i++]==='*'?n*atom():n/atom();return n}
  function sum(){let n=product();while(input[i]==='+'||input[i]==='-')n=input[i++]==='+'?n+product():n-product();return n}
  const out=sum()
  if(i!==input.length)throw Error('Use the DuckDB build for SQL functions.')
  return Number.isFinite(out)?out:null
}
function localJoin(s:Step,left:Row[],right:Row[],results:Results) {
  const {mode='LEFT',left:lk='',right:rk='',dedup}=s.cfg
  const fields=results[s.inputs[0]].fields, rfields=results[s.inputs[1]].fields
  const renamed=uniqueRight(fields,rfields)
  const byKey=new Map<Scalar,Row[]>(), seen=new Set<Row>(),frequencies=new Map<Scalar,number>()
  const out:Row[]=[]
  const append=(l?:Row,r?:Row)=>{
    if(out.length>=250000)throw Error('Preview join exceeds 250,000 rows. Use the DuckDB build.')
    out.push(Object.fromEntries([...fields.map(f=>[f.name,l?.[f.name]??null]),...rfields.map((f,i)=>[renamed[i].name,r?.[f.name]??null])]))
  }
  for(const r of right){const arr=byKey.get(r[rk])||[];arr.push(r);byKey.set(r[rk],arr)}
  if(dedup)for(const [k,rows]of byKey){
    rows.sort((a,b)=>{for(const f of rfields){const d=compare(a[f.name],b[f.name]);if(d)return d}return 0})
    byKey.set(k,rows.slice(0,1))
  }
  let missed=0
  for(const l of left){
    const key=l[lk],matches=key==null?[]:byKey.get(key)||[]
    if(!matches.length){missed++;if(mode==='LEFT'||mode==='FULL')append(l)}
    else{
      if(matches.length>1)frequencies.set(key,(frequencies.get(key)||0)+matches.length-1)
      for(const r of matches){seen.add(r);append(l,r)}
    }
  }
  if(mode==='RIGHT'||mode==='FULL')for(const rows of byKey.values())for(const r of rows)if(!seen.has(r))append(undefined,r)
  const keys=Array.from(frequencies,([k,extra])=>({key:String(k),matches:byKey.get(k)!.length,extra})).sort((a,b)=>b.extra-a.extra||a.key.localeCompare(b.key)).slice(0,5)
  const alerts=diagnose({kind:'join',left:left.length,output:out.length,keys,missing:['INNER','RIGHT'].includes(mode)?missed:0,
    unmatched:mode==='LEFT'?missed:0,nullFields:renamed.map(f=>f.name)})
  return {out,alerts,fields:[...fields,...renamed]}
}
function grouped(left:Row[],c:Config){
  const groups=new Map<Scalar,Row[]>()
  if(!c.group)groups.set(null,[])
  for(const r of left){const key=c.group?r[c.group]:null;const a=groups.get(key)||[];a.push(r);groups.set(key,a)}
  return Array.from(groups,([key,rows])=>{
    const vals=rows.map(r=>c.metric?r[c.metric]:1).filter(v=>v!=null)
    let n:Scalar=null
    if(c.fn==='COUNT')n=vals.length
    else if(vals.length){
      if(c.fn==='MIN'||c.fn==='MAX')n=vals.reduce((a,b)=>(compare(a,b)>0)===(c.fn==='MIN')?b:a)
      else {n=vals.reduce<number>((a,b)=>a+Number(b),0);if(c.fn==='AVG')n/=vals.length;if(!Number.isFinite(n))throw Error('Choose a numeric metric.')}
    }
    return {...(c.group?{[c.group]:key}:{}),[aggregateName(c)]:n} as Row
  })
}
export const executeLocal:Execution=async(steps,tables)=>{
  const full:Record<string,Row[]>={},results:Results={}
  for(const s of topological(steps,false)){
    try{
      const c=s.cfg,[l,r]=s.inputs,left=full[l]||[],columns=results[l]?.fields||[]
      if(s.inputs.some(id=>results[id]?.error))throw Error('Resolve the upstream node first.')
      bodySQL(s,tables,schemas(results))
      let rows:Row[]=[],fallback:Column[]=columns,alerts:ReturnType<typeof diagnose>=[]
      const check=(name?:string,cols:Column[]=columns)=>{if(name&&!cols.some(f=>f.name===name))throw Error('Unknown column: '+name)}
      switch(s.kind){
        case 'source':{
          const t=tables[c.dataset!]
          if(!t)throw Error('Choose a dataset.')
          if(t.format==='parquet')throw Error('Open the DuckDB edition for Parquet.')
          rows=t.rows||csv(new TextDecoder().decode(t.bytes));if(!rows.length)throw Error('No data rows')
          break
        }
        case 'join': {
          check(c.left);check(c.right,results[r].fields)
          const joined=localJoin(s,left,full[r],results)
          rows=joined.out;alerts=joined.alerts;fallback=joined.fields;break
        }
        case 'filter':check(c.column);rows=left.filter(row=>condition(row,c));alerts=diagnose({left:left.length,output:rows.length,kind:s.kind});break
        case 'aggregate': check(c.metric);check(c.group);rows=grouped(left,c);fallback=[...columns.filter(f=>f.name===c.group),{name:aggregateName(c),type:'DOUBLE'}];break
        case 'derive': rows=left.map(row=>({...row,[c.alias!]:arithmetic(c.expr!,row)}));fallback=[...columns,{name:c.alias!,type:'DOUBLE'}];break
        case 'chart':{
          const p=resolveChart(c,columns)
          rows=[...left].sort((a,b)=>!p.y?0:a[p.y]==null?1:b[p.y]==null?-1:compare(a[p.y],b[p.y])*(p.order==='ASC'?1:-1)||compare(a[p.x],b[p.x])).slice(0,p.limit);break
        }
      }
      full[s.id]=rows
      const fields=describe(rows,fallback).map(f=>{
        const valid=rows.map(r=>r[f.name]).filter(v=>v!=null)
        return {...f,distinct:new Set(valid).size,nulls:rows.length-valid.length,bins:histogram(rows.slice(0,512),f)}
      })
      results[s.id]={count:rows.length,rows:rows.slice(0,20),fields,alerts,chartRows:s.kind==='chart'?rows:undefined}
    }catch(e){results[s.id]=errorResult(e instanceof Error?e.message:String(e))}
  }
  return {results,page:async(id,start,size)=>full[id]?.slice(start,start+size)||[],close:async()=>{}}
}
