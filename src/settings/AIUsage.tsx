import {useLayoutEffect,useRef,useState,type PointerEvent,type ReactNode} from 'react';
import type {AIAdminUsage,AIBudgetSettings,AIConfig} from '../api';
import {aiAmountError,axisDays,cumulative,limit,spent,tokens} from '../components/aiConfigValues';
import {MoreMenu} from '../components/MoreMenu';
import {UserAvatar} from '../components/UserAvatar';
import {ChevronRight,TrendingUp,User} from '../icons';
import type {AIUsageTotals,ManagedUser} from '../types';
import {None,Seg} from './frame';
import {Find} from './PersonAccess';

export type Unit='money'|'tokens';
export type Group='人员'|'部门'|'模型';
const GROUPS=[{id:'人员',label:'人员'},{id:'部门',label:'部门'},{id:'模型',label:'模型'}] as const;
const COUNT:Record<Group,string>={人员:'人',部门:'个部门',模型:'个模型'};
const money=(value:number|string)=>Number(value).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const lastName=(path:string|null|undefined)=>path?.split('/').at(-1)?.trim()||'未分配部门';
export type UsageProps={usage:AIAdminUsage;users:ManagedUser[];config:AIConfig;unit:Unit;group:Group;onGroup:(group:Group)=>void};
type Line={id:string;name:string;note?:string;user?:ManagedUser;value:number;quota:number|null};

function linesOf({usage,config,users,unit,group}:Pick<UsageProps,'usage'|'config'|'users'|'unit'|'group'>):Line[] {
  const value=(row:AIUsageTotals)=>unit==='money'?spent(row):row.total_tokens;
  const rows=group==='人员'?usage.users.map(row=>({row,id:row.owner_id,name:row.display_name,note:lastName(row.department),user:users.find(item=>item.id===row.owner_id),quota:row.monthly_cny===null?null:Number(row.monthly_cny)}))
    :group==='部门'?usage.departments.map(row=>({row,id:row.department,name:lastName(row.department),quota:null}))
    :usage.models.map(row=>({row,id:row.model,name:config.model_capabilities.find(item=>item.id===row.model)?.name??row.model,quota:null}));
  return rows.filter(({row})=>row.requests>0).map(({row,...line})=>({...line,value:value(row)})).sort((a,b)=>b.value-a.value);
}
/** 一行一个：看金额时，人的长条是占自己预算的多少；其余是和最多的那个比。 */
const Lines=({lines,unit,group,peak}:{lines:Line[];unit:Unit;group:Group;peak:number})=><div className="ai-lines" data-people={group==='人员'||undefined}>{lines.map(line=>{
  const person=group==='人员',capped=unit==='money'&&person,quota=capped?line.quota:null,over=quota!==null&&line.value>quota,near=quota!==null&&!over&&line.value>=quota*.8,share=capped?quota?line.value/quota:over?1:null:line.value/(peak||1);
  return <div key={line.id}>{person&&<UserAvatar user={line.user??{id:line.id,display_name:line.name}} className="sx-face"/>}<p title={line.note?`${line.name}，${line.note}`:line.name}>{line.name}{line.note&&<small>{line.note}</small>}</p><i data-none={share===null||undefined}><b style={{width:`${Math.min(100,(share??0)*100)}%`}} data-bad={over||undefined}/></i>
    {capped&&<em data-bad={over||undefined}>{over?'超出预算':near?'接近预算':''}</em>}<span>{unit==='money'?money(line.value):tokens(line.value)}{unit==='money'&&<small>{quota!==null?` / ${limit(quota)} 元`:' 元'}</small>}</span></div>;
})}</div>;
export const Foot=({children,note,onClick}:{children:ReactNode;note?:ReactNode;onClick:()=>void})=><button type="button" className="ai-foot" onClick={onClick}><span>{children}<ChevronRight size={16} aria-hidden="true"/></span>{note&&<small>{note}</small>}</button>;
export const Big=({label,value,unit,facts}:{label:string;value:ReactNode;unit:string;facts:[string,ReactNode,boolean?][]})=><div className="ai-big"><div><small>{label}</small><p><strong>{value}</strong>{unit}</p></div><dl>{facts.map(([name,text,bad])=><div key={name}><dt>{name}</dt><dd data-bad={bad||undefined}>{text}</dd></div>)}</dl></div>;

/** 当月累计：停上去看某一天；看金额时画出预算、提醒线和按现在速度的走向。 */
function Curve({points,unit,today,last,budget,expected}:{points:number[];unit:Unit;today:number;last:number;budget:number|null;expected:number}) {
  const box=useRef<HTMLDivElement>(null),[width,setWidth]=useState(0),[day,setDay]=useState<number|null>(null);
  useLayoutEffect(()=>{const element=box.current!,read=()=>setWidth(element.clientWidth);read();const watch=new ResizeObserver(read);watch.observe(element);return()=>watch.disconnect();},[]);
  const phone=width<500,height=phone?168:196,floor=height-24,now=points[today-1],cash=unit==='money',drawn=cash&&budget&&budget<=Math.max(expected,now)*4?budget:null,top=Math.max(drawn??0,cash?expected:now,now,cash?1:1e-9)*(cash?1.04:1.15);
  const x=(at:number)=>last>1?(at-1)*width/(last-1):0,y=(value:number)=>floor-value/top*(floor-4),path=points.map((value,index)=>`${x(index+1).toFixed(1)} ${y(value).toFixed(1)}`).join(' L');
  const words=(value:number)=>cash?`${money(value)} 元`:tokens(value),look=(event:PointerEvent)=>{const at=Math.round((event.clientX-box.current!.getBoundingClientRect().left)/width*(last-1))+1;setDay(at>=1&&at<=today?at:null);};
  const roomy=!drawn||y(drawn*.8)-y(drawn)>=20;
  return <div className="ai-curve" ref={box} style={{height}} onPointerMove={look} onPointerDown={look} onPointerLeave={()=>setDay(null)}>{width>0&&<svg width={width} height={height} role="img" aria-label={`本月 1 日到今天的累计${cash?'金额':'用量'}，共 ${words(now)}`}>
    <defs><linearGradient id="ai-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0"/><stop offset="1"/></linearGradient></defs>
    {drawn&&([[drawn,`预算 ${limit(drawn)} 元`,'is-cap'],[drawn*.8,'80% 提醒','is-near']] as const).map(([value,name,kind])=><g key={kind}><line className={kind} x1="0" x2={width} y1={y(value)} y2={y(value)}/>{/* 两条线挨得太近时只写预算，写在线的右端上面，字不和线叠在一起 */}{(roomy||kind==='is-cap')&&<text x={roomy?0:width} textAnchor={roomy?undefined:"end"} y={y(value)+(roomy?17:-7)}>{name}</text>}</g>)}
    <path d={`M0 ${floor} L${path} L${x(today)} ${floor}Z`} fill="url(#ai-fill)"/><path className="is-line" d={`M${path}`}/><line className="is-base" x1="0" x2={width} y1={floor} y2={floor}/>
    {cash&&today<last&&<path className="is-ahead" d={`M${x(today)} ${y(now)} L${width} ${y(expected)}`}/>}<circle cx={x(today)} cy={y(now)} r="5"/>
    {day&&<><line className="is-look" x1={x(day)} x2={x(day)} y1="0" y2={floor}/><circle cx={x(day)} cy={y(points[day-1])} r="5"/></>}
    {axisDays(today,last).filter(item=>!phone||[1,today,last].includes(item.day)||item.day===10&&today>16).map(item=><text key={item.day} x={x(item.day)} y={height-4} textAnchor={item.day===1?'start':item.day===last?'end':'middle'} data-now={item.day===today||undefined}>{item.label}</text>)}</svg>}
    {day&&<div className="ai-tip" style={{left:x(day)>width/2?x(day)-168:x(day)+12}}><p>{day} 日</p><span>当天<b>{words(points[day-1]-(points[day-2]??0))}</b></span><span>累计<b>{words(points[day-1])}</b></span></div>}</div>;
}

/** 这个月用了多少、用在哪、预算还剩多少。 */
export function Usage({onAll,onBudget,phoneUnit,...props}:UsageProps&{onAll:()=>void;onBudget:()=>void;phoneUnit:ReactNode}) {
  const {usage,config,unit,group,onGroup}=props,{totals}=usage,cash=unit==='money',value=config.budget.value;
  const [year,month,today]=usage.today.split('-').map(Number),last=new Date(Date.UTC(year,month,0)).getUTCDate();
  const used=spent(totals),budget=value.company_monthly_cny===null?null:Number(value.company_monthly_cny),expected=used/today*last,over=budget!==null&&used>budget,share=budget?Math.round(used/budget*100):null;
  const lines=linesOf(props),points=cumulative(usage.days.map(row=>({day:row.day,value:cash?spent(row):row.total_tokens})),today),rest=lines.slice(4),sum=rest.reduce((all,line)=>all+line.value,0),[number,scale='']=tokens(totals.total_tokens).split(' '),own=Object.keys(value.user_overrides).length;
  return <>
    <div className="sx-card ai-top">{phoneUnit}{cash?<Big label={`${month} 月已用`} value={money(used)} unit={share===null?'元':`元，占预算 ${share}%`} facts={[over?['超出',`${money(used-budget)} 元`,true]:[budget===null?'预算':'剩余',budget===null?'未设置':`${money(budget-used)} 元`],['预计月底',`${Math.round(expected).toLocaleString('zh-CN')} 元`],['其中待核对',`${money(totals.pending_cny)} 元`]]}/>
      :<Big label={`${month} 月已用`} value={number} unit={`${scale} Token`} facts={[['输入',tokens(totals.input_tokens)],['其中缓存',tokens(totals.cached_tokens)],['输出',tokens(totals.output_tokens)]]}/>}
      {(totals.requests>0||totals.total_tokens>0)&&<Curve {...{points,unit,today,last,budget,expected}}/>}</div>
    <div className="ai-duo"><section className="sx-card ai-panel"><header><h3>{cash?'费用分布':'用量分布'}</h3>{lines.length>0&&<Seg label="分组" value={group} items={GROUPS} onChange={onGroup}/>}</header>{lines.length?<><Lines lines={lines.slice(0,4)} unit={unit} group={group} peak={lines[0].value}/><Foot onClick={onAll} note={rest.length>0&&`其余 ${rest.length} ${COUNT[group]} ${cash?`${money(sum)} 元`:tokens(sum)}`}>查看全部 {lines.length} {COUNT[group]}</Foot></>:<None icon={TrendingUp} title="本月暂无用量" note="有人使用后，在此显示费用和用量"/>}</section>
      <section className="sx-card ai-panel"><header><h3>每月预算</h3></header><dl className="ai-facts">{[['公司',budget===null?'未设置':`${limit(budget)} 元`],['每人默认',value.user_monthly_cny===null?'未设置':`${limit(value.user_monthly_cny)} 元`],['单独设置',own?`${own} 人`:'无']].map(([name,text])=><div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl><Foot onClick={onBudget}>调整预算</Foot></section></div>
  </>;
}

export function UsageAll(props:UsageProps) {
  const lines=linesOf(props);
  return <div className="sx-page"><div className="sx-card ai-list"><header><h3>{Number(props.usage.month.slice(5))} 月，{lines.length} {COUNT[props.group]}</h3><Seg label="分组" value={props.group} items={GROUPS} onChange={props.onGroup}/></header>
    {lines.length?<Lines lines={lines} unit={props.unit} group={props.group} peak={lines[0].value}/>:<None icon={TrendingUp} title="本月暂无用量"/>}</div><small className="ai-note">已删除的聊天，用量仍计入本月。</small></div>;
}

/** 每月预算：公司、每人默认、单独设置；单独设置里空着就是按默认。 */
export function Budget({budget,users,usage,busy,onChange}:{budget:AIBudgetSettings;users:ManagedUser[];usage:AIAdminUsage|null;busy:boolean;onChange:(budget:AIBudgetSettings)=>void}) {
  const [query,setQuery]=useState(''),first=useRef(new Set(Object.keys(budget.user_overrides))).current,own=Object.keys(budget.user_overrides).length;
  type Value=AIBudgetSettings['company_monthly_cny'];
  const field=(label:string,value:Value|undefined,blank:string,change:(value:string)=>void)=><label className="ai-in"><input aria-label={label} inputMode="decimal" autoComplete="off" maxLength={24} placeholder={blank} disabled={busy} value={value===null||value===undefined?'':String(value)} aria-invalid={!!value&&!!aiAmountError(String(value),1e9,true)} onChange={event=>change(event.target.value.trim())}/>{value!==null&&value!==undefined&&value!==''&&<em>元</em>}</label>;
  const words=query.trim().toLocaleLowerCase(),usedBy=new Map((usage?.users??[]).map(row=>[row.owner_id,spent(row)])),shown=users.filter(user=>`${user.display_name} ${user.username} ${user.department??''}`.toLocaleLowerCase().includes(words)).sort((a,b)=>Number(first.has(b.id))-Number(first.has(a.id))||(usedBy.get(b.id)??0)-(usedBy.get(a.id)??0));
  const change=(id:string,value:Value|undefined)=>{const next={...budget.user_overrides};if(value===undefined)delete next[id];else next[id]=value;onChange({...budget,user_overrides:next});};
  return <div className="sx-page">
    <div className="sx-card ai-caps"><div><p>公司每月<small>{usage?`已用 ${money(spent(usage.totals))} 元`:'全公司合计'}</small></p>{field('公司每月预算',budget.company_monthly_cny,'不提醒',value=>onChange({...budget,company_monthly_cny:value||null}))}</div><div><p>每人默认<small>适用于未单独设置的人</small></p>{field('每人默认预算',budget.user_monthly_cny,'不提醒',value=>onChange({...budget,user_monthly_cny:value||null}))}</div></div>
    <small className="ai-note">达到 80% 时，在选择模型的菜单中提醒，超出后仍可使用。留空表示不提醒。</small>
    <div className="sx-card ai-list"><header><h3>单独设置{own>0&&<small>{own} 人</small>}</h3><Find label="搜索姓名、账号或部门" value={query} onChange={setQuery}/></header>
      {shown.length?<div className="ai-people">{shown.map(user=>{
        const has=user.id in budget.user_overrides,value=budget.user_overrides[user.id],used=usedBy.get(user.id)??0,mine=has?value:budget.user_monthly_cny,cap=mine===null||mine===''?null:Number(mine),over=cap!==null&&used>cap,near=!!cap&&!over&&used>=cap*.8;
        return <div key={user.id}><UserAvatar user={user} className="sx-face"/><p>{user.display_name}<small>{lastName(user.department)}</small></p>{used>0&&<small>本月 {money(used)} 元{(over||near)&&<em data-bad={over||undefined}>{over?'超出预算':'接近预算'}</em>}</small>}{field(`${user.display_name}的每月预算`,value,has&&value===null?'不提醒':'按默认',next=>change(user.id,next||undefined))}
          <MoreMenu label={`${user.display_name}的预算`} disabled={busy} align="r" value={!has?'default':value===null?'none':''} options={[{value:'default',label:'按默认'},{value:'none',label:'不提醒'}]} onSelect={next=>change(user.id,next==='none'?null:undefined)}/></div>;
      })}</div>:<None icon={User} title={words?`未找到「${query.trim()}」`:'暂无账号'} note={words?'可更换姓名或部门后再搜索':undefined}/>}</div>
  </div>;
}
