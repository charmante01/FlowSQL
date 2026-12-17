// npm run test:browser, optionally with BASE_URL=... or -- --portable.
import {chromium} from 'playwright'
import {createServer} from 'vite'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'

const portable=process.argv.includes('--portable')
let browser,server
const python=process.env.PYTHON||(process.platform==='win32'?'python':'python3')
try {
  let base=process.env.BASE_URL
  if(portable)base=pathToFileURL(resolve('portable/FlowSQL-Preview.html')).href
  if(!base){
    server=await createServer({server:{host:'127.0.0.1',port:5178}})
    await server.listen()
    base=server.resolvedUrls.local[0]
  }
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined})
  const page=await browser.newPage({viewport:{width:1344,height:756},acceptDownloads:true})
  const errors=[],external=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  page.on('request',req=>{
    const u=new URL(req.url());if(['http:','https:'].includes(u.protocol)&&u.origin!==new URL(base).origin)external.push(u.origin)
  })
  const act=(name,scope=page)=>scope.locator('[data-act="'+name+'"]').first().click()
  const node=id=>page.locator('[data-id="'+id+'"]')
  const done=()=>page.waitForFunction(()=>!document.querySelector('#status')?.textContent.includes('Running')&&!!document.querySelector('#status')?.textContent)
  async function save(action,scope=page){
    const waiting=page.waitForEvent('download')
    await act(action,scope)
    const result=await waiting
    return readFileSync(await result.path())
  }
  await page.goto(base)
  await page.locator('.banner').filter({hasText:'+28%'}).waitFor({timeout:60000})
  assert.match(await node('revenue').innerText(),/128,000/)
  await page.screenshot({path:'test-results-demo.png'})
  await act('tab:Diagnostics')
  assert.match(await page.locator('.diagnostics').innerText(),/10001/)
  await act('tab:Preview');await act('next')
  await page.getByText('Page 2 / 64').waitFor()
  await act('fix');await page.locator('.solved').waitFor();await done()
  assert.match(await node('revenue').innerText(),/100,000/)
  assert.equal(await page.locator('.edge-label.danger').count(),0)
  await act('export')
  const sql=(await save('download')).toString()
  assert.match(sql,/DISTINCT ON/)
  await act('python')
  const py=(await save('download')).toString()
  assert.match(py,/duckdb.connect/)
  execFileSync(python,['-c','import ast,sys; ast.parse(sys.stdin.read())'],{input:py})
  if(!portable){
    const check='import duckdb,sys; rows=duckdb.sql(sys.stdin.read()).fetchall(); assert sum(r[1] for r in rows)==100000, rows'
    execFileSync(python,['-c',check],{input:sql})
    execFileSync(python,['-c',py])
  }
  await act('hide-modal')
  await node('revenue').locator('header strong').click()
  for(const plot of ['bar','horizontal','line','area','scatter','donut']){
    await act('plot:'+plot);await done()
    await node('revenue').locator('.plot svg').first().waitFor()
    assert.ok(await node('revenue').locator('.plot svg :is(rect,path,circle)').count()>0)
  }
  const png=await save('save:png',node('revenue')),svg=await save('save:svg',node('revenue'))
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
  assert.ok(svg.toString().includes('<svg')&&svg.toString().includes('Revenue Chart'))
  await act('visualize',node('aggregate'));await done()
  assert.equal(await page.locator('.node.chart').count(),2)
  await act('fit')
  const source=node('discounts').locator('header strong'),box=await source.boundingBox()
  await page.mouse.move(box.x+3,box.y+3);await page.mouse.down();await page.mouse.move(box.x+30,box.y+24,{steps:5});await page.mouse.up()
  assert.ok((await source.boundingBox()).x>box.x+15)
  const oldZoom=await page.locator('#percent').textContent()
  await page.mouse.move(120,195);await page.mouse.wheel(0,-100);await page.waitForTimeout(150)
  assert.notEqual(await page.locator('#percent').textContent(),oldZoom)
  const world=page.locator('.world'),before=await world.getAttribute('style')
  await page.mouse.move(9,170);await page.mouse.down();await page.mouse.move(45,220,{steps:4});await page.mouse.up()
  assert.notEqual(await world.getAttribute('style'),before)
  await page.locator('input[type=file]').setInputFiles({name:'products.csv',mimeType:'text/csv',buffer:Buffer.from('name,score\nA,27\nB,13\n')})
  await done();await page.locator('.drawer .preview-table').getByText('score',{exact:true}).waitFor()
  await act('add:filter',page.locator('.toolbar'));await done()
  await page.locator('[data-cfg=column]').selectOption('score');await done()
  await page.locator('[data-cfg=op]').selectOption('>');await done()
  await page.locator('[data-cfg=value]').fill('20');await page.locator('[data-cfg=value]').press('Enter');await done()
  await page.locator('.banner').filter({hasText:'50% row drop'}).waitFor()
  if(!portable){
    const file=execFileSync(python,['-c',"import duckdb, tempfile, os, sys; d=tempfile.TemporaryDirectory(); p=os.path.join(d.name,'x.parquet'); duckdb.sql('select 9 as parquet_score').write_parquet(p); sys.stdout.buffer.write(open(p,'rb').read())"])
    await page.locator('input[type=file]').setInputFiles({name:'test.parquet',mimeType:'application/octet-stream',buffer:file})
    await page.locator('.preview-table').getByText('parquet_score',{exact:true}).waitFor()
  }
  await page.setViewportSize({width:390,height:844});await page.waitForTimeout(300)
  await page.screenshot({path:'test-results-mobile.png'})
  assert.deepEqual(errors,[])
  assert.deepEqual(external,[])
  console.log('FlowSQL browser checks passed:',portable?'portable preview':'DuckDB-WASM')
} finally {await browser?.close();await server?.close()}
