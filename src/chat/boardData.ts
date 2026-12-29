// 销售看板的数据：模型只写时段和部门，数字由服务器查，查到的存在那条回答里
export type Period='month'|'last_month'|'quarter'|'year';
export const PERIODS:{id:Period;name:string}[]=[{id:'month',name:'本月'},{id:'last_month',name:'上月'},{id:'quarter',name:'本季度'},{id:'year',name:'今年'}];
type Totals={total:number;orders:number|null;people:number|null};
export type Department={name:string;value:number;base:number};
export type Summary=Totals&{period:Period;title:string;against:string;scope:string;start:string;end:string;base_start:string;base_end:string;open:boolean;as_of:string|null;compare_allowed?:boolean;compare_reason?:string;base:Totals;departments:Department[]};
export type Point={start:string;end:string;value:number};
export type Slot={state:'loading'|'ready'|'failed';summary?:Summary;items?:Point[];error?:string};
export type Slots=Partial<Record<Period,Slot>>;

export const readPeriod=(value:unknown):Period=>PERIODS.find(item=>item.id===value||item.name===value)?.id??'month';

type Read=<T>(path:string)=>Promise<T>;
export type Board={read:()=>Slots;watch:(changed:()=>void)=>()=>void;load:(period:Period)=>Promise<void>;start:(first:Period)=>void};
/** 先查当前时段，再一个个查好其余时段；同一时段不会同时查两次 */
export function createBoard(message:string,department:string,read:Read):Board {
  let slots:Slots={},started=false;
  const listeners=new Set<()=>void>(),running=new Map<Period,Promise<void>>();
  const put=(period:Period,slot:Slot)=>{slots={...slots,[period]:slot};listeners.forEach(listener=>listener());};
  const path=(period:Period,part:string)=>`/api/feedback/answers/${encodeURIComponent(message)}/board?${new URLSearchParams({period,part,...(department&&{department})})}`;
  const load=(period:Period)=>{
    const now=running.get(period);if(now)return now;
    if(slots[period]?.state==='ready')return Promise.resolve();
    const work=(async()=>{
      let summary=slots[period]?.summary;
      put(period,{state:'loading',summary});
      try{
        summary??=await read<Summary>(path(period,'summary'));
        put(period,{state:'loading',summary});
        const {items}=await read<{items:Point[]}>(path(period,'series'));
        put(period,{state:'ready',summary,items});
      }catch(error){put(period,{state:'failed',summary,error:error instanceof Error?error.message:'没有查到'});}
      finally{running.delete(period);}
    })();
    running.set(period,work);
    return work;
  };
  return {read:()=>slots,load,watch:changed=>{listeners.add(changed);return ()=>listeners.delete(changed);},
    start:first=>{if(started)return;started=true;void (async()=>{await load(first);if(slots[first]?.state!=='ready'){started=false;return;}for(const {id} of PERIODS)if(!slots[id])await load(id);})();}};
}
const boards=new Map<string,Board>();
/** 复制时只取已经查到的，不再发起查询 */
export const boardRead=(message:string,department:string):Slots=>boards.get(`${message}|${department}`)?.read()??{};
export function boardOf(message:string,department:string,read:Read):Board {
  const key=`${message}|${department}`;let board=boards.get(key);
  if(!board)boards.set(key,board=createBoard(message,department,read));
  return board;
}

// ---- 算数和文字 ----
const day=(value:string)=>{const [year,month,date]=value.split('-').map(Number);return {year,month,date};};
export const wan=(value:number,top=Math.abs(value))=>(value/1e4).toLocaleString('zh-CN',{maximumFractionDigits:top>=1e6?0:top>=1e5?1:2});
export const rate=(now:number|null,before:number|null)=>now===null||!before||before<0?null:(now-before)/before*100;
export const percent=(value:number|null)=>value===null?'—':`${value>0?'+':value<0?'−':''}${Math.abs(value).toFixed(1)}%`;
export function dates(start:string,end:string) {
  const a=day(start),b=day(end);
  return start===end?`${a.month} 月 ${a.date} 日`:a.month===b.month?`${a.month} 月 ${a.date}–${b.date} 日`:`${a.month} 月 ${a.date} 日至 ${b.month} 月 ${b.date} 日`;
}
export function moment(value:string|null):string {
  const time=value?new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value)?value:value+'Z'):null;
  if(!time||Number.isNaN(time.getTime()))return '';
  const part=Object.fromEntries(new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(time).map(item=>[item.type,item.value]));
  return `${part.month}-${part.day} ${part.hour}:${part.minute}`;
}
export type Figure={key:'total'|'orders'|'average'|'people';name:string;value:string;unit:string;change:number|null};
export function figures({total,orders,people,base,compare_allowed}:Summary):Figure[] {
  const allowed=compare_allowed!==false,each=orders?total/orders:null,before=base.orders?base.total/base.orders:null;
  const delta=(a:number|null,b:number|null)=>allowed?rate(a,b):null;
  const found:(Figure|false)[]=[
    {key:'total',name:'出库实销',value:wan(total),unit:'万元',change:delta(total,base.total)},
    orders!==null&&{key:'orders',name:'出库单',value:orders.toLocaleString('zh-CN'),unit:'单',change:delta(orders,base.orders)},
    each!==null&&{key:'average',name:'平均每单',value:(each/1e4).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}),unit:'万元',change:delta(each,before)},
    people!==null&&{key:'people',name:'有业绩人数',value:people.toLocaleString('zh-CN'),unit:'人',change:delta(people,base.people)},
  ];
  return found.filter(item=>item!==false);
}
export const falling=(rows:Department[])=>rows.filter(row=>row.value<row.base).sort((a,b)=>(a.value-a.base)-(b.value-b.base));

/** 每格代表多少：取 1、2、5 开头的整数，最高一柱不超过 8 格 */
export function cellSize(top:number):number {
  if(top<=0)return 1e4;
  const raw=top/8,power=10**Math.floor(Math.log10(raw));
  return [1,2,5,10].map(step=>step*power).find(step=>step>=raw-1e-9)!;
}
export type Bar={label:string;tick:boolean;name:string;value:number;cells:number;share:number;open:boolean};
export function bars(summary:Summary,items:Point[]):{rows:number;cell:number|null;bars:Bar[];title:string} {
  const daily=summary.period==='month'||summary.period==='last_month',top=Math.max(0,...items.map(item=>item.value)),cell=daily?cellSize(top):null;
  const count=(value:number)=>value<=0||!cell?0:Math.max(1,Math.round(value/cell));
  const last=items.length-1;
  return {title:daily?'每日实销':summary.period==='quarter'?'每周实销':'每月实销',cell,rows:Math.max(1,...items.map(item=>count(item.value))),bars:items.map((item,index)=>{
    const {month,date}=day(item.start);
    return {label:daily?`${date}`:summary.period==='year'?`${month} 月`:`${month}-${date}`,name:summary.period==='year'?`${month} 月`:dates(item.start,item.end),value:item.value,cells:count(item.value),share:top>0?Math.max(0,item.value)/top:0,open:summary.open&&index===last,
      tick:daily?date===1||date%7===0&&last-index>2||index===last:summary.period==='year'||index%3===0};
  })};
}
/** 明细页上方的分段合计：按天的按周合，按周的按月合，按月的按季合 */
export function groups(summary:Summary,items:Point[]):{name:string;value:number}[] {
  const found:{key:string;start:string;end:string;value:number;name:string}[]=[];
  for(const item of items){
    const {month,date,year}=day(item.start),daily=item.start===item.end&&summary.period!=='quarter'&&summary.period!=='year';
    const key=daily?`${Math.floor((Date.UTC(year,month-1,date)/864e5+3)/7)}`:summary.period==='year'?`${Math.ceil(month/3)}`:`${month}`;
    const last=found[found.length-1];
    if(last?.key===key){last.value+=item.value;last.end=item.end;}
    else found.push({key,start:item.start,end:item.end,value:item.value,name:daily?'':summary.period==='year'?`${'一二三四'[Number(key)-1]}季度`:`${month} 月开始的几周`});
  }
  return found.map(({name,start,end,value})=>({name:name||dates(start,end),value}));
}
export function remark(summary:Summary,items?:Point[]):string {
  if(summary.compare_allowed===false)return '出库实销，未扣退货；按系统比较许可不与前期比较。';
  const gap=items?summary.total-items.reduce((sum,item)=>sum+item.value,0):0;
  return `出库实销，未扣退货；${summary.against}为 ${dates(summary.base_start,summary.base_end)}。${Math.abs(gap)>=100?`各段合计与总额差 ${wan(Math.abs(gap))} 万元，查询期间数据有更新。`:''}`;
}
/** 复制成文字 */
export function summaryText(summary:Summary):string {
  const change=(value:number|null)=>value===null?'':`（较${summary.against} ${percent(value)}）`;
  const allowed=summary.compare_allowed!==false;
  const table=allowed?['| 部门 | 实销（万元） | '+summary.against+' | 变化 |','| --- | --- | --- | --- |',...summary.departments.map(row=>`| ${row.name.replace(/\|/g,'\\|')} | ${wan(row.value)} | ${wan(row.base)} | ${percent(rate(row.value,row.base))} |`)]:
    ['| 部门 | 实销（万元） |','| --- | --- |',...summary.departments.map(row=>`| ${row.name.replace(/\|/g,'\\|')} | ${wan(row.value)} |`)];
  const note=allowed?'':`比较口径说明：${summary.compare_reason||'当前口径不可比较'}；不输出跨期差额与增长率。`;
  return [`### ${summary.title}销售看板（${summary.scope}）`,note,figures(summary).map(item=>`- ${item.name}：${item.value} ${item.unit}${change(item.change)}`).filter(Boolean).join('\n'),
    table.join('\n'),
    [remark(summary),moment(summary.as_of)&&`数据截至 ${moment(summary.as_of)}`].filter(Boolean).join('')].filter(Boolean).join('\n\n');
}
