import {useEffect,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent,type PointerEvent} from 'react';
import {ArrowUp,Maximize,Minus,Plus,Seal} from '../icons';
import {lessMotion,useMotion} from '../motion';
import {BACK,MOVE,OPEN,driftOf,ease,newMover,pullTo,slide,swellTo,wayTo,type Mover} from './graphMotion';
import {placeKey,placesOf,shapeOf,whereOf,type Knowledge,type Link} from './brainData';

type Spot=[number,number];
type View={x:number;y:number;s:number};
/** 名字太长就断成两行，不拆开数字和英文 */
function nameLines(name:string,narrow:boolean){
  if(name.length<=(narrow?8:11))return [name];
  const comma=name.indexOf('，');if(comma>1&&comma<name.length-2)return [name.slice(0,comma),name.slice(comma+1)].map(line=>line.length>14?line.slice(0,13)+'…':line);
  let cut=Math.ceil(Math.min(name.length,26)/2);while(cut<name.length-1&&/[\w.]/.test(name[cut])&&/[\w. ]/.test(name[cut-1]))cut++;
  const rest=name.slice(cut).trim();return [name.slice(0,cut).trim(),rest.length>14?rest.slice(0,13)+'…':rest];
}
/** 同一主题靠在一起，有关的拉近，名字互不压住 */
function arrange(rows:Knowledge[],links:Link[],W:number,H:number):Record<string,Spot>{
  const size=new Map<string,number>();rows.forEach(row=>size.set(row.topic,(size.get(row.topic)??0)+1));
  const topics=[...size.keys()].sort((a,b)=>size.get(b)!-size.get(a)!),middle=new Map(topics.map((topic,index):[string,Spot]=>{
    const far=index?.45+.55*index/(topics.length-1):0,turn=index*2.4;return [topic,[W*(.46+.44*far*Math.cos(turn)),H*(.46+.4*far*Math.sin(turn))]];
  }));
  let seed=7;const chance=()=>(seed=seed*16807%2147483647)/2147483647-.5;
  const nodes=rows.map(row=>{const [cx,cy]=middle.get(row.topic)!,lines=nameLines(row.title,false);return {id:row.id,cx,cy,x:cx+chance()*170,y:cy+chance()*150,w:Math.max(...lines.map(line=>line.length))*13+14,h:30+lines.length*17};});
  const by=new Map(nodes.map(node=>[node.id,node])),pulls=links.flatMap(link=>{const a=by.get(link.one),b=by.get(link.other);return a&&b?[[a,b] as const]:[];}),rounds=Math.max(120,Math.min(700,Math.round(1.6e6/(nodes.length**2||1))));
  const apart=(sideways=false)=>{
    let touching=false;
    for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){
      const a=nodes[i],b=nodes[j],dx=b.x-a.x,dy=b.y-a.y,ox=(a.w+b.w)/2+20-Math.abs(dx),oy=(dy>0?a:b).h+20-Math.abs(dy);if(ox<=0||oy<=0)continue;touching=true;
      if(sideways||ox<oy*1.3){const half=ox*.5*Math.sign(dx||1);a.x-=half;b.x+=half;}else{const half=oy*.5*Math.sign(dy||1);a.y-=half;b.y+=half;}
    }
    // 右下角留给卡片，左下角留给说明
    for(const node of nodes){
      node.x=Math.min(W-node.w/2-8,Math.max(node.w/2+8,node.x));node.y=Math.min(H-node.h,Math.max(92,node.y));
      const right=node.x+node.w/2-W+346,low=node.y+node.h-H+220;if(right>0&&low>0){if(right<low)node.x-=right;else node.y-=low;}
      const left=390-node.x+node.w/2,under=node.y+node.h-H+48;if(left>0&&under>0){if(left<under)node.x+=left;else node.y-=under;}
    }
    return touching;
  };
  for(let round=0;round<rounds;round++){
    const cool=1-round/rounds;
    for(const [a,b] of pulls){const dx=b.x-a.x,dy=b.y-a.y,far=Math.hypot(dx,dy)||1,step=(far-120)/far*.03*cool;a.x+=dx*step;a.y+=dy*step;b.x-=dx*step;b.y-=dy*step;}
    for(const node of nodes){node.x+=(node.cx-node.x)*.02*cool;node.y+=(node.cy-node.y)*.02*cool;}
    apart();
  }
  // 还压着的继续推开；上下卡住了就往两边让
  for(let round=0;round<600&&apart(round%3===2);round++);
  return Object.fromEntries(nodes.map(node=>[node.id,[node.x,node.y]]));
}

/** 知识图谱：慢慢漂；停上去或点一个，有关的亮起来；拖一个，有关的跟着动。手机只留这一条和它有关的，点旁边的就换到中间。
 * 位置每一帧直接写到画面上，不经过 React。 */
export function BrainGraph({rows,links,phone,onOpen,onUse}:{rows:Knowledge[];links:Link[];phone:boolean;onOpen:(id:string)=>void;onUse?:(row:Knowledge)=>void}){
  const box=useRef<HTMLDivElement>(null),[room,setRoom]=useState<{w:number;h:number}|null>(null),motion=useMotion();
  useLayoutEffect(()=>{
    const node=box.current!,read=()=>setRoom(old=>old?.w===node.clientWidth&&old.h===node.clientHeight?old:{w:node.clientWidth,h:node.clientHeight});
    read();const watch=new ResizeObserver(read);watch.observe(node);return()=>watch.disconnect();
  },[]);
  const known=useMemo(()=>new Map(rows.map(row=>[row.id,row])),[rows]),near=useMemo(()=>{
    const map=new Map<string,string[]>();for(const {one,other} of links)if(known.has(one)&&known.has(other)){map.set(one,[...map.get(one)??[],other]);map.set(other,[...map.get(other)??[],one]);}
    return map;
  },[links,known]);
  const best=(some:Knowledge[])=>[...some].sort((a,b)=>Number(b.pinned??false)-Number(a.pinned??false)||(near.get(b.id)?.length??0)-(near.get(a.id)?.length??0))[0]?.id??'';
  const [scope,setScope]=useState('all'),[picked,setPicked]=useState(()=>best(rows)),[hover,setHover]=useState(''),[coming,setComing]=useState(false);
  const inside=(row?:Knowledge)=>!!row&&(scope==='all'||placeKey(row)===scope),on=known.has(picked)?picked:best(rows.filter(inside)),chosen=known.get(on);
  // 停在哪条上就看哪条；没停就看选中的
  const focus=!phone&&known.has(hover)?hover:'',eye=focus||on,beside=new Set(near.get(eye));
  // 知识多了，画布跟着变大
  const world=useMemo(()=>{if(!room)return null;const grow=Math.max(1,Math.sqrt(rows.length/34));return {w:Math.max(room.w,1040*grow),h:Math.max(room.h,660*grow)};},[room,rows.length]);
  const spread=useMemo(()=>world&&!phone?arrange(rows,links,world.w,world.h):null,[world,phone,rows,links]);
  const fit=useMemo(():View=>{if(!room||!world||phone)return {x:0,y:0,s:1};const s=Math.min(room.w/world.w,room.h/world.h);return {s,x:(room.w-world.w*s)/2,y:(room.h-world.h*s)/2};},[room,world,phone]);
  const goal=useMemo(():Record<string,Spot>=>{
    if(!room)return {};if(!phone)return spread??{};
    const {w,h}=room,spots:Record<string,Spot>={},around=(near.get(on)??[]).filter(id=>{const row=known.get(id);return row&&(scope==='all'||placeKey(row)===scope);}).slice(0,8),top=84,low=h-278,cy=top+(low-top)*.42,rx=Math.min(w/2-62,150);
    if(on)spots[on]=[w/2,cy];
    around.forEach((id,index)=>{// 名字都写在点的下面：四个时斜着放，下半边留高一点
      const count=around.length,angle=count===2?Math.PI*[.8,.2][index]:-Math.PI/2+(index+(count===4?.5:0))*2*Math.PI/count,up=Math.sin(angle);spots[id]=[w/2+Math.cos(angle)*rx,cy+up*(up<0?cy-top:low-cy)];});
    return spots;
  },[room,phone,spread,on,near,known,scope]);
  const drawn=rows.filter(row=>goal[row.id]),wires=links.filter(({one,other})=>goal[one]&&goal[other]&&(!phone||one===on||other===on));
  const phase=useMemo(()=>new Map([...new Set(rows.map(row=>row.topic))].map((topic,index)=>[topic,index*1.7])),[rows]),own=useMemo(()=>new Map(rows.map((row,index)=>[row.id,index*2.399])),[rows]);

  // 每一帧都要用的东西
  const live=useRef({movers:new Map<string,Mover>(),view:fit,go:null as {from:View;to:View;at:number}|null,trip:null as {way:string[];at:number;long:number}|null,
    held:null as {id:string;x:number;y:number;from:Spot;to:Spot;on:boolean}|null,pan:null as {x:number;y:number;from:View;on:boolean}|null,born:0,drift:0,last:0,frame:0,letGo:0});
  const dots=useRef(new Map<string,SVGGElement>()),lines=useRef(new Map<string,SVGLineElement>()),sheet=useRef<SVGGElement>(null),spark=useRef<SVGCircleElement>(null),tag=useRef<SVGGElement>(null),home=useRef<HTMLButtonElement>(null);
  const radius=(row:Knowledge)=>row.layer==='personal'||row.status!=='official'?7.5:row.pinned?13:11;
  const scene={rows:drawn,wires,on,hover:focus,beside,phone,room,coming},shown=useRef(scene);shown.current=scene;

  const draw=(time:number)=>{
    const it=live.current,{rows:list,wires:strings,on:center,hover:over,beside:kin,phone:small,room:space,coming:still}=shown.current,less=lessMotion(),dt=it.last?Math.min(.034,(time-it.last)/1000):.016,held=it.held?.on?it.held:null;
    let busy=false;it.frame=0;it.last=time;if(!space)return;
    it.drift+=((less?0:1)-it.drift)*(less?1:Math.min(1,dt*3));if(!less)busy=true;
    if(it.go){const k=less?1:ease(Math.min(1,(time-it.go.at)/400)),{from,to}=it.go;it.view={x:from.x+(to.x-from.x)*k,y:from.y+(to.y-from.y)*k,s:from.s+(to.s-from.s)*k};if(k<1)busy=true;else it.go=null;}
    sheet.current?.setAttribute('transform',`translate(${it.view.x.toFixed(2)} ${it.view.y.toFixed(2)}) scale(${it.view.s.toFixed(4)})`);
    const lead=held&&it.movers.get(held.id),pulled=held?new Set(near.get(held.id)):null;
    for(const row of list){
      const mover=it.movers.get(row.id),node=dots.current.get(row.id);if(!mover||!node)continue;
      // 指着的、按住的先停下，不然点不中
      mover.calm+=((row.id===over||it.held?.id===row.id?0:1)-mover.calm)*Math.min(1,dt*5);
      const [dx,dy]=driftOf(time/1000,phase.get(row.topic)??0,own.get(row.id)??0),ax=dx*it.drift*mover.calm,ay=dy*it.drift*mover.calm;
      if(held&&held.id===row.id){mover.off=[held.to[0]-mover.home[0]-ax,held.to[1]-mover.home[1]-ay];mover.speed=[0,0];}
      else{
        const to:Spot=held&&lead&&pulled!.has(row.id)?[(held.to[0]-lead.home[0])*.38,(held.to[1]-lead.home[1])*.38]:[0,0];
        if(less){mover.off=to;mover.speed=[0,0];}else pullTo(mover,to,small||held?MOVE:BACK,dt);
      }
      mover.x=mover.home[0]+ax+mover.off[0];mover.y=mover.home[1]+ay+mover.off[1];
      const base=radius(row),want=row.id===center&&!still?14/base:row.id===over?1.35:kin.has(row.id)?1.12:1;
      if(less)mover.size=want;else if(time>=it.born+mover.wait)swellTo(mover,want,OPEN,dt);
      const size=Math.max(0,mover.size);
      node.setAttribute('transform',`translate(${mover.x.toFixed(2)} ${mover.y.toFixed(2)})`);
      node.style.setProperty('--size',size.toFixed(3));node.style.setProperty('--seen',Math.min(1,size).toFixed(3));
      if(row.id===center)tag.current?.setAttribute('transform',`translate(${mover.x.toFixed(2)} ${mover.y.toFixed(2)})`);
    }
    for(const {one,other} of strings){
      const a=it.movers.get(one),b=it.movers.get(other),line=lines.current.get(one+other);if(!a||!b||!line)continue;
      line.setAttribute('x1',a.x.toFixed(2));line.setAttribute('y1',a.y.toFixed(2));line.setAttribute('x2',b.x.toFixed(2));line.setAttribute('y2',b.y.toFixed(2));line.style.strokeOpacity=Math.max(0,Math.min(1,a.size,b.size)).toFixed(3);
    }
    if(it.trip&&spark.current){
      const {way,at,long}=it.trip,gone=(time-at)/long;
      if(gone>=1){it.trip=null;spark.current.style.display='none';setComing(false);}
      else{const far=Math.min(way.length-1-1e-6,slide(Math.max(0,gone))*(way.length-1)),leg=Math.floor(far),a=it.movers.get(way[leg]),b=it.movers.get(way[leg+1]);
        if(a&&b){spark.current.style.display='';spark.current.setAttribute('cx',(a.x+(b.x-a.x)*(far-leg)).toFixed(2));spark.current.setAttribute('cy',(a.y+(b.y-a.y)*(far-leg)).toFixed(2));}busy=true;}
    }
    // 选中的跑到画面外，边上留个箭头
    const mover=it.movers.get(center);
    if(home.current&&mover){
      const x=mover.home[0]*it.view.s+it.view.x,y=mover.home[1]*it.view.s+it.view.y,away=x<0||y<0||x>space.w||y>space.h,arrow=home.current;arrow.toggleAttribute('data-away',away);
      if(away){arrow.style.left=Math.max(36,Math.min(space.w-36,x))+'px';arrow.style.top=Math.max(96,Math.min(space.h-(x>space.w-350?250:60),y))+'px';arrow.style.setProperty('--turn',(Math.atan2(y-space.h/2,x-space.w/2)+Math.PI/2).toFixed(3)+'rad');}
    }
    if(busy)it.frame=requestAnimationFrame(tick.current);
  };
  const painter=useRef(draw);painter.current=draw;
  const tick=useRef((time:number)=>painter.current(time)),wake=()=>{const it=live.current;if(!it.frame){it.last=0;it.frame=requestAnimationFrame(tick.current);}};

  // 位置变了：第一次从中间散开；手机换一条时，从原来的地方滑过去
  useLayoutEffect(()=>{
    const it=live.current,first=!it.movers.size,less=lessMotion(),old=it.movers,middle=goal[on]??Object.values(goal)[0];if(!middle)return;
    it.movers=new Map(Object.entries(goal).map(([id,spot]):[string,Mover]=>{
      const was=old.get(id),mover=was??newMover(spot);
      if(was&&phone){mover.off=[was.x-spot[0],was.y-spot[1]];mover.speed=[0,0];}
      else if(!was){mover.off=first?[(middle[0]-spot[0])*.35,(middle[1]-spot[1])*.35]:phone?[middle[0]-spot[0],middle[1]-spot[1]]:[0,0];if(!less){mover.size=0;if(first)mover.wait=Math.min(700,Math.hypot(spot[0]-middle[0],spot[1]-middle[1])*.9);}}
      mover.home=spot;return [id,mover];
    }));
    if(first)it.born=performance.now();
  },[goal,on,phone]);
  useLayoutEffect(()=>{const it=live.current;it.view=fit;it.go=null;},[fit]);
  // 刚画出来就摆好，不会先在角落闪一下
  useLayoutEffect(()=>{const it=live.current;cancelAnimationFrame(it.frame);painter.current(performance.now());});
  useEffect(()=>{wake();},[motion]);
  useEffect(()=>()=>cancelAnimationFrame(live.current.frame),[]);
  // 选中的名字垫一层底，按字的宽度来
  const ready=!!room;
  useLayoutEffect(()=>{
    const names=[...tag.current?.querySelectorAll('text')??[]],back=tag.current?.querySelector('rect');if(!back||!names.length)return;
    const size=parseFloat(getComputedStyle(names[0]).fontSize)||14,wide=Math.max(...names.map(name=>name.getComputedTextLength()));
    names.forEach((name,index)=>name.setAttribute('y',String(27+size+index*(size+6))));
    back.setAttribute('x',String(-wide/2-10));back.setAttribute('width',String(wide+20));back.setAttribute('height',String(names.length*(size+6)+8));
  },[on,chosen?.title,phone,ready]);

  const glideTo=(to:View)=>{live.current.go={from:{...live.current.view},to,at:performance.now()};wake();};
  const zoomed=(by:number,x:number,y:number):View=>{const {x:vx,y:vy,s}=live.current.view,next=Math.max(Math.min(.6,fit.s),Math.min(2.2,s*by));return {s:next,x:x-(x-vx)*next/s,y:y-(y-vy)*next/s};};
  const wheel=useRef(zoomed);wheel.current=zoomed;
  useEffect(()=>{
    const node=box.current;if(!node||phone)return;
    const turn=(event:WheelEvent)=>{event.preventDefault();const at=node.getBoundingClientRect();live.current.go=null;live.current.view=wheel.current(Math.exp(-event.deltaY*.0015),event.clientX-at.left,event.clientY-at.top);wake();};
    const canvas=node.querySelector('svg')!;canvas.addEventListener('wheel',turn,{passive:false});return()=>canvas.removeEventListener('wheel',turn);
  },[phone]);
  const [dragging,setDragging]=useState(false),stopDrag=useRef<(()=>void)|null>(null);
  useEffect(()=>()=>stopDrag.current?.(),[]);
  // 按下以后听整个窗口，拖得再快也不会丢
  const grab=(event:PointerEvent<SVGSVGElement>)=>{
    if(event.button||stopDrag.current)return;
    const it=live.current,finger=event.pointerId,id=(event.target as Element).closest<SVGGElement>('[data-id]')?.dataset.id,mover=id?it.movers.get(id):undefined,start={x:event.clientX,y:event.clientY,on:false};
    if(id&&mover)it.held={...start,id,from:[mover.x,mover.y],to:[mover.x,mover.y]};else if(!phone)it.pan={...start,from:{...it.view}};else return;
    const move=(now:globalThis.PointerEvent)=>{
      const held=it.held??it.pan;if(now.pointerId!==finger||!held||phone)return;const x=now.clientX-held.x,y=now.clientY-held.y;
      if(!held.on){if(Math.hypot(x,y)<5)return;held.on=true;setDragging(true);}
      if(it.held)it.held.to=[it.held.from[0]+x/it.view.s,it.held.from[1]+y/it.view.s];else{it.go=null;it.view={...it.pan!.from,x:it.pan!.from.x+x,y:it.pan!.from.y+y};}
      wake();
    },stop=()=>{
      window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);stopDrag.current=null;
      if((it.held??it.pan)?.on){it.letGo=performance.now();setDragging(false);}it.held=null;it.pan=null;
    },end=(now:globalThis.PointerEvent)=>{if(now.pointerId===finger){stop();wake();}};
    stopDrag.current=stop;window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);
  };
  const pick=(id:string)=>{
    const it=live.current;if(performance.now()-it.letGo<120)return;
    if(id===on){if(phone)onOpen(id);return;}
    const way=phone||lessMotion()?null:wayTo(on,id,near,next=>inside(known.get(next)));
    it.trip=way&&{way,at:performance.now(),long:380+100*(way.length-2)};if(spark.current)spark.current.style.display='none';
    setComing(!!way);setPicked(id);const spot=spread?.[id];if(!spot||!room)return;
    // 被卡片挡住或贴着边，就挪开一点
    const {x,y,s}=it.view,sx=spot[0]*s+x,sy=spot[1]*s+y;let dx=0,dy=0;
    if(sx>room.w-350&&sy>room.h-250)dx=room.w-380-sx;if(sx<60)dx=60-sx;if(sx>room.w-60)dx=room.w-60-sx;if(sy<90)dy=90-sy;if(sy>room.h-60)dy=room.h-60-sy;
    if(dx||dy)glideTo({s,x:x+dx,y:y+dy});
  };
  const settle=()=>{live.current.trip=null;if(spark.current)spark.current.style.display='none';setComing(false);};
  const look=(id:string)=>{setScope(id);const some=rows.filter(row=>id==='all'||placeKey(row)===id);if(!some.some(row=>row.id===on)){settle();setPicked(best(some));}};
  const comeBack=()=>{const spot=goal[on];if(spot&&room)glideTo({s:live.current.view.s,x:room.w*.45-spot[0]*live.current.view.s,y:room.h*.45-spot[1]*live.current.view.s});};
  const press=(event:KeyboardEvent,id:string)=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();pick(id);}};
  const chips=[{id:'all',label:'全部'},...placesOf(rows),...(rows.some(row=>row.layer==='personal')?[{id:'personal/我的',label:'我的'}]:[])];
  return <div ref={box} className="brain-graph" data-dragging={dragging||undefined} data-focus={!!focus||undefined}>
    <svg role="group" aria-label="知识图谱" onPointerDown={grab}><g ref={sheet}>
      {wires.map(({one,other})=><line key={one+other} ref={node=>{if(node)lines.current.set(one+other,node);else lines.current.delete(one+other);}} data-lit={one===eye||other===eye||undefined} data-off={!inside(known.get(one))||!inside(known.get(other))||undefined}/>)}
      {drawn.map(row=>{const off=!phone&&!inside(row),mine=row.id===on;return <g key={row.id} ref={node=>{if(node)dots.current.set(row.id,node);else dots.current.delete(row.id);}} className="brain-dot" data-id={row.id} data-kind={row.layer==='personal'?'mine':row.status==='official'?'official':undefined} data-on={mine&&!coming||undefined} data-lit={beside.has(row.id)||row.id===eye||undefined} data-off={off||undefined}
        role="button" tabIndex={off?-1:0} aria-label={row.title} aria-pressed={mine} onClick={()=>pick(row.id)} onKeyDown={event=>press(event,row.id)}
        onPointerEnter={event=>{if(event.pointerType!=='touch'&&!live.current.held&&!live.current.pan)setHover(row.id);}} onPointerLeave={()=>setHover('')} onFocus={event=>{if(event.currentTarget.matches(':focus-visible'))setHover(row.id);}} onBlur={()=>setHover('')}>
        <circle className="is-hit" r="24"/>{mine&&!coming&&<><circle className="is-halo" r="18"/><circle className="is-pulse" r="14"/></>}<circle className="is-ring" r="20"/><circle className="is-dot" r={radius(row)}/>{radius(row)>7.5&&<g className="is-seal"><Seal x={-radius(row)*.75} y={-radius(row)*.75} size={radius(row)*1.5}/></g>}{nameLines(row.title,phone).map((line,index)=><text key={index} y={27+index*17}>{line}</text>)}</g>;})}
      {chosen&&goal[on]&&<g ref={tag} className="brain-tag" data-id={on} data-off={coming||(!phone&&!inside(chosen))||undefined} aria-hidden="true" onClick={()=>pick(on)}><rect y="22" rx="8"/>{nameLines(chosen.title,phone).map((line,index)=><text key={index}>{line}</text>)}</g>}
      <circle ref={spark} className="brain-spark" r="6" style={{display:'none'}}/>
    </g></svg>
    <div className="brain-graph__places" role="group" aria-label="看哪里的知识">{chips.map(chip=><button key={chip.id} type="button" aria-pressed={scope===chip.id} onClick={()=>look(chip.id)}>{chip.label}</button>)}</div>
    <div className="brain-graph__key" aria-hidden="true"><span className="is-official"><i><Seal size={16}/></i>正式口径</span><span><i/>AI 整理</span><span className="is-mine"><i/>我的</span><span className="is-now"><i/>正在看</span></div>
    {!phone&&<><div className="brain-graph__zoom"><button type="button" aria-label="缩小" onClick={()=>glideTo(zoomed(.8,room!.w/2,room!.h/2))}><Minus size={18}/></button><button type="button" aria-label="放大" onClick={()=>glideTo(zoomed(1.25,room!.w/2,room!.h/2))}><Plus size={18}/></button><button type="button" aria-label="看全部" title="看全部" onClick={()=>glideTo(fit)}><Maximize size={18}/></button></div>
      <button ref={home} type="button" className="brain-graph__home" aria-label="回到选中的知识" title="回到选中的知识" onClick={comeBack}><ArrowUp size={18}/></button></>}
    {chosen&&<div className="brain-graph__card"><div key={on}><p>{whereOf(chosen)}{chosen.status==='official'?<Seal size={18} role="img" aria-label="正式口径"/>:null}{chosen.remark&&<em className="is-old">{chosen.remark.split('：')[0]}</em>}</p><h2>{chosen.title}</h2><p className="is-lead">{shapeOf(chosen).lead}</p></div>
      <div className="brain-graph__acts">{onUse&&<button type="button" className="pane-act is-main" onClick={()=>onUse(chosen)}>用它提问</button>}<button type="button" className="pane-act" onClick={()=>onOpen(on)}>打开</button></div></div>}
  </div>;
}
