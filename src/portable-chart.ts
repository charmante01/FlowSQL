import {colors,derivePlot,esc,number,tiny} from './view.ts'
import type {ChartHost} from './view.ts'
export const drawPortable:ChartHost=(el,rows,fields,cfg)=>{
  const {p,points,groups}=derivePlot(rows,fields,cfg)
  if(!points.length){el.textContent='Select a numeric Y column.';return ()=>{}}
  const w=342,h=163,x0=38,y0=9,y1=h-25,x1=w-9
  const extent=points.map(d=>d.value)
  const hi=Math.max(1,cfg.scaleMax||0,...extent),lo=Math.min(0,...extent),range=hi-lo
  const color=(i:number)=>colors[(p.color?groups.indexOf(points[i].group):p.plot==='donut'?i:0)%colors.length]
  const y=(v:number)=>y1-(v-lo)*(y1-y0)/range
  const step=(x1-x0)/points.length
  const continuous=p.plot==='scatter'&&points.every(d=>Number.isFinite(+d.label))
  const minx=Math.min(...points.map(d=>+d.label)),maxx=Math.max(...points.map(d=>+d.label))
  const x=(i:number)=>continuous?x0+5+(+points[i].label-minx)*(x1-x0-10)/(maxx-minx||1):x0+step*(i+.5)
  const txt=(x:number,y:number,v:string,anchor='middle')=>'<text x="'+x+'" y="'+y+'" text-anchor="'+anchor+'" font-size="10" fill="#97a5bc" font-family="Arial, sans-serif">'+esc(v)+'</text>'
  let pieces=''
  if(p.plot==='donut'){
    let angle=-Math.PI/2
    const total=points.reduce((a,d)=>a+Math.abs(d.value),0)||1
    points.forEach((d,i)=>{
      const end=angle+Math.abs(d.value)/total*(Math.PI*2-0.00001)
      const at=(a:number)=>(w/2+57*Math.cos(a))+' '+(h/2+57*Math.sin(a))
      pieces+='<path data-point="'+i+'" fill="none" stroke="'+color(i)+'" stroke-width="31" d="M '+at(angle)+' A 57 57 0 '+(end-angle>Math.PI?1:0)+' 1 '+at(end)+'"/>'
      angle=end
    })
    pieces+=txt(w/2,h/2+4,tiny(total))
  }else if(p.plot==='horizontal'){
    const band=(h-15)/points.length
    const dx=(v:number)=>78+(w-106)*(v-lo)/range
    points.forEach((d,i)=>{
      const top=7+band*i
      pieces+='<rect data-point="'+i+'" x="'+Math.min(dx(0),dx(d.value))+'" y="'+top+'" width="'+Math.abs(dx(d.value)-dx(0))+'" height="'+band*.7+'" rx="2" fill="'+color(i)+'"/>'
      if(i%Math.ceil(points.length/7)===0)pieces+=txt(70,top+band*.35+3,d.label.slice(0,11),'end')+txt(dx(d.value)+3,top+band*.35+3,tiny(d.value),'start')
    })
  }else{
    for(let i=0;i<=4;i++){
      const v=lo+range*i/4, gy=y(v)
      pieces+='<path d="M'+x0+' '+gy+'H'+x1+'" stroke="#2a3444" stroke-dasharray="3 3"/>'+txt(x0-6,gy+3,tiny(v),'end')
    }
    if(p.plot==='line'||p.plot==='area'){
      groups.forEach((group,g)=>{
        const idx=points.flatMap((d,i)=>d.group===group?[i]:[])
        const path='M'+idx.map(i=>x(i)+' '+y(points[i].value)).join(' L')
        if(p.plot==='area')pieces+='<path d="'+path+' L'+x(idx[idx.length-1])+' '+y(0)+' L'+x(idx[0])+' '+y(0)+' Z" fill="'+colors[g%colors.length]+'" opacity=".18"/>'
        pieces+='<path d="'+path+'" stroke-width="2.5" fill="none" stroke="'+colors[g%colors.length]+'"/>'
      })
    }
    points.forEach((d,i)=>{
      const bar=Math.min(31,step*.62)
      if(p.plot==='bar')pieces+='<rect data-point="'+i+'" x="'+(x(i)-bar/2)+'" y="'+Math.min(y(0),y(d.value))+'" width="'+bar+'" height="'+Math.max(.5,Math.abs(y(d.value)-y(0)))+'" rx="3" fill="'+color(i)+'"/>'
      else pieces+='<circle data-point="'+i+'" cx="'+x(i)+'" cy="'+y(d.value)+'" r="4.5" fill="'+color(i)+'"/>'
      if(i%Math.ceil(points.length/6)===0)pieces+=txt(x(i),h-6,d.label.length>8?d.label.slice(0,6)+'…':d.label)
    })
  }
  el.innerHTML='<svg viewBox="0 0 '+w+' '+h+'" width="100%" height="100%">'+pieces+'</svg><div class="tip" hidden></div>'
  const tip=el.querySelector('.tip') as HTMLElement
  el.onpointermove=e=>{
    const index=(e.target as SVGElement).getAttribute('data-point')
    if(index==null){tip.hidden=true;return}
    const d=points[+index];tip.textContent=d.label+(p.color?' · '+d.group:'')+' : '+number(d.value)
    tip.hidden=false
  }
  el.onpointerleave=()=>{tip.hidden=true}
  return ()=>{el.onpointermove=null;el.onpointerleave=null}
}

