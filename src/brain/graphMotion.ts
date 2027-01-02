/** 图谱怎么动：数值都出自动效规范。弹性写成「多久到位、弹多少」。 */
type Spring=readonly [pull:number,brake:number];
const spring=(seconds:number,bounce:number):Spring=>[(2*Math.PI/seconds)**2,4*Math.PI*(1-bounce)/seconds];
export const BACK=spring(.34,.4),OPEN=spring(.36,.14),MOVE=spring(.42,.14);
const curve=(a:number,b:number,c:number,d:number)=>(at:number)=>{
  let low=0,high=1,t=at;
  for(let round=0;round<16;round++){if(3*a*t*(1-t)**2+3*c*t*t*(1-t)+t**3<at)low=t;else high=t;t=(low+high)/2;}
  return 3*b*t*(1-t)**2+3*d*t*t*(1-t)+t**3;
};
export const ease=curve(.22,1,.36,1),slide=curve(.32,.72,0,1);
/** 慢慢漂：最多偏 8，同一主题一起漂，每个点再有一点自己的 */
const DRIFT=8;
export const driftOf=(seconds:number,group:number,own:number):[number,number]=>[
  (Math.sin(seconds*.55+group)*.62+Math.sin(seconds*.83+own)*.38)*DRIFT,
  (Math.cos(seconds*.47+group*1.3)*.62+Math.sin(seconds*.71+own*1.7)*.38)*DRIFT,
];
/** 一个点现在在哪：home 是它的家，off 是离家多远（会弹回去），size 是大小 */
export type Mover={home:[number,number];x:number;y:number;off:[number,number];speed:[number,number];size:number;swell:number;calm:number;wait:number};
export const newMover=(home:[number,number]):Mover=>({home,x:home[0],y:home[1],off:[0,0],speed:[0,0],size:1,swell:0,calm:1,wait:0});
/** 往目标弹一步；停稳了返回 false */
export function pullTo(mover:Mover,to:readonly [number,number],[pull,brake]:Spring,dt:number){
  let busy=false;
  for(const axis of [0,1] as const){
    mover.speed[axis]+=((to[axis]-mover.off[axis])*pull-mover.speed[axis]*brake)*dt;mover.off[axis]+=mover.speed[axis]*dt;
    if(Math.abs(mover.speed[axis])>.5||Math.abs(to[axis]-mover.off[axis])>.05)busy=true;
  }
  return busy;
}
export function swellTo(mover:Mover,to:number,[pull,brake]:Spring,dt:number){
  mover.swell+=((to-mover.size)*pull-mover.swell*brake)*dt;mover.size+=mover.swell*dt;
  return Math.abs(mover.swell)>.01||Math.abs(to-mover.size)>.002;
}
/** 沿着连线怎么走过去；绕得太远（超过四段）就不走 */
export function wayTo(from:string,to:string,near:Map<string,string[]>,open:(id:string)=>boolean):string[]|null{
  const before=new Map<string,string|null>([[from,null]]),queue=[from];
  for(let id=queue.shift();id!==undefined&&id!==to;id=queue.shift())for(const next of near.get(id)??[])if(!before.has(next)&&open(next)){before.set(next,id);queue.push(next);}
  if(!before.has(to))return null;
  const way:string[]=[];for(let id:string|null|undefined=to;id;id=before.get(id))way.unshift(id);
  return way.length<=5?way:null;
}
