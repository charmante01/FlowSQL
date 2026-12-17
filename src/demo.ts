import type {Kind, Tables, Step, Row} from './core.ts'
export const categories=['Electronics','Apparel','Home','Beauty','Sports','Books']
export function sample():Tables {
  const orders:Row[]=[], customers:Row[]=[], discounts:Row[]=[]
  const prices=[149,79,95,62,133,84,98,48,152,31,169,67,133,94,106,50,150,62,138,79,121,54,146,88,112]
  const regions=['West','South','Central','East','North']
  for(let i=0;i<125;i++)customers.push({id:2001+i,region:regions[(i*3)%5],segment:i%4?'Consumer':'Business'})
  for(let i=0;i<1000;i++){
    const order_id=10001+i
    orders.push({order_id,category:categories[(i*7+Math.floor(i/25))%6],amount:prices[i%25],customer_id:2001+(i*23)%125,order_date:'2026-'+String(1+Math.floor(i/90)).padStart(2,'0')+'-'+String(1+(i*7)%27).padStart(2,'0')})
    discounts.push({order_id,promo_code:['SAVE10','WINTER','PLUS5','NEW15','BUNDLE'][i%5]})
    if(i%25<7)discounts.push({order_id,promo_code:'STACK20'})
  }
  return {orders:{name:'orders.csv',rows:orders},discounts:{name:'discounts.csv',rows:discounts},customers:{name:'customers.csv',rows:customers}}
}
export const labels:Record<Kind,string>={source:'Source',filter:'Filter',join:'Join',aggregate:'Aggregate',derive:'Derive Column',chart:'Chart'}
export function demo():Step[] {
  return [
    {id:'orders',kind:'source',label:'orders.csv',x:26,y:46,inputs:[],cfg:{dataset:'orders'}},
    {id:'customers',kind:'source',label:'customers.csv',x:26,y:253,inputs:[],cfg:{dataset:'customers'}},
    {id:'enrich',kind:'join',label:'Customer lookup',x:316,y:59,inputs:['orders','customers'],cfg:{mode:'LEFT',left:'customer_id',right:'id'}},
    {id:'discounts',kind:'source',label:'discounts.csv',x:316,y:262,inputs:[],cfg:{dataset:'discounts'}},
    {id:'join',kind:'join',label:'Left Join',x:612,y:117,inputs:['enrich','discounts'],cfg:{mode:'LEFT',left:'order_id',right:'order_id'}},
    {id:'aggregate',kind:'aggregate',label:'Aggregate',x:916,y:123,inputs:['join'],cfg:{group:'category',fn:'SUM',metric:'amount',alias:'revenue'}},
    {id:'revenue',kind:'chart',label:'Revenue Chart',x:1210,y:54,inputs:['aggregate'],cfg:{title:'Revenue Chart',plot:'bar',x:'category',y:'revenue',limit:6,scaleMax:32000,order:'DESC'}}
  ]
}

