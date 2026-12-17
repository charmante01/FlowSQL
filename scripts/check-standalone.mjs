// Deterministic smoke check of the built inline script with a tiny DOM adapter.
// This catches packaging and controller errors but is not a rendering or Playwright test.
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
const html=readFileSync(new URL('../portable/FlowSQL-Preview.html',import.meta.url),'utf-8')
const script=html.split('<script>')[1].split('</script>')[0]
const store=new Map(),events={}
function get(name){
  if(!store.has(name))store.set(name,{
    clientWidth:1344,clientHeight:name==='.stage'?388:756,style:{},dataset:{},hidden:false,innerHTML:'',
    querySelector:get,querySelectorAll:() => [],classList:{toggle(){},add(){},remove(){}},
    getBoundingClientRect:()=>({x:0,y:0,left:0,top:0,bottom:12}),
    addEventListener:(type,fn)=>{events[name+' '+type]=fn}
  })
  return store.get(name)
}
const doc={querySelector:get,getElementById:get}
const win={setTimeout,addEventListener(){}}
runInNewContext(script,{document:doc,window:win,setTimeout,clearTimeout,AbortController,innerWidth:1344,innerHeight:756,TextDecoder,console})
await sleep(80)
assert.match(get('root').innerHTML,/Flow.*SQL/)
assert.match(get('#cards').innerHTML,/128,000/)
assert.match(get('#lines').innerHTML,/\+28% fan-out/)
assert.match(get('.drawer').innerHTML,/promo_code/)
function click(action){
 const t={dataset:{act:action},closest:s=>s==='[data-act]'?t:null,getBoundingClientRect:()=>({left:0,bottom:0})}
 events['.app click']({target:t})
}
click('fix');await sleep(150)
assert.match(get('#cards').innerHTML,/100,000/)
assert.ok(!get('#lines').innerHTML.includes('28% fan-out'))
click('tab:Diagnostics')
assert.match(get('.drawer').innerHTML,/No cardinality/)
click('undo');await sleep(70)
assert.match(get('#cards').innerHTML,/128,000/)
click('next');await sleep(20)
assert.match(get('.drawer').innerHTML,/No cardinality|Top offending/)
click('tab:Preview')
assert.match(get('.drawer').innerHTML,/Page 2 \/ 64/)
click('visualize');await sleep(50)
assert.match(get('#cards').innerHTML,/New chart/)
click('plot:donut');await sleep(130)
assert.match(get('.drawer').innerHTML,/class="on" data-act="plot:donut"/)
click('export');await sleep(15)
assert.match(get('#modal').innerHTML,/WITH &quot;flow_orders/)
click('python');await sleep(15)
assert.match(get('#modal').innerHTML,/import duckdb/)
console.log('Inline script smoke OK: initial view, deduplication, undo, diagnostics, pagination, chart creation, chart mode and SQL/Python export.')
