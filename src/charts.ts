import * as echarts from 'echarts'
import {colors,derivePlot,tiny} from './view.ts'
import type {ChartHost} from './view.ts'
import {isNumber} from './core.ts'

export const drawEChart:ChartHost=(el,rows,fields,cfg)=>{
  const {p,points,groups}=derivePlot(rows,fields,cfg)
  if(!points.length){el.textContent='Select a numeric Y column.';return ()=>{}}
  const chart=echarts.init(el,undefined,{renderer:'svg'})
  const horizontal=p.plot==='horizontal'
  const continuous=p.plot==='scatter'&&isNumber(fields.find(f=>f.name===p.x)?.type||'')
  const axis={axisLine:{show:false},axisTick:{show:false},axisLabel:{color:'#9ba7bd',fontSize:10,hideOverlap:true},splitLine:{show:false}}
  const xAxis={...axis,type:continuous?'value':'category',data:continuous?undefined:points.map(d=>d.label),axisLabel:{...axis.axisLabel,width:horizontal?62:52,overflow:'truncate',formatter:continuous?tiny:undefined}}
  const yAxis={...axis,type:'value',max:cfg.scaleMax?Math.max(cfg.scaleMax,...points.map(d=>d.value)):undefined,axisLabel:{...axis.axisLabel,formatter:tiny},splitLine:{show:true,lineStyle:{color:'#2b3342',type:'dashed'}}}
  const tooltip={trigger:'item',renderMode:'richText',backgroundColor:'#101520',textStyle:{color:'#edf1ff',fontSize:11},borderColor:'#454e61',confine:true}
  const series=groups.map((name,i)=>({
    name:p.color?name:p.y,type:p.plot==='horizontal'?'bar':p.plot==='area'?'line':p.plot,
    data:points.map(d=>d.group!==name?null:continuous?[+d.label,d.value]:d.value),
    stack:groups.length>1&&['bar','horizontal'].includes(p.plot)?'groups':undefined,
    connectNulls:true,barMaxWidth:34,symbolSize:p.plot==='scatter'?8:5,
    areaStyle:p.plot==='area'?{opacity:0.22}:undefined,
    itemStyle:{color:colors[i%colors.length],borderRadius:horizontal?[0,3,3,0]:[3,3,0,0]}
  }))
  const option=p.plot==='donut'?{tooltip,series:[{type:'pie',radius:['45%','78%'],label:{show:false},data:points.map((d,i)=>({value:d.value,name:d.label+(p.color?' · '+d.group:''),itemStyle:{color:colors[(p.color?groups.indexOf(d.group):i)%colors.length]}}))}]}:
    {tooltip,grid:{top:12,right:12,bottom:26,left:horizontal?70:43},xAxis:horizontal?yAxis:xAxis,yAxis:horizontal?xAxis:yAxis,series}
  chart.setOption({...option,color:colors,animation:false,backgroundColor:'transparent'} as echarts.EChartsOption)
  const ro=new ResizeObserver(()=>chart.resize())
  ro.observe(el)
  return ()=>{ro.disconnect();chart.dispose()}
}

