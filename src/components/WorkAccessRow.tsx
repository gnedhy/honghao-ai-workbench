import {Fragment,useState,type ReactNode} from 'react';
import {Check,ChevronRight,SearchX} from 'lucide-react';
import {WORK_ROLE_LABELS,type AccessLevel,type WorkDuties,type WorkDutyChoice} from '../types';
import {SearchField} from './SearchField';
import {EmptyState} from './WorkbenchLayout';
import {WorkbenchOptionMenu} from './WorkbenchMenus';

type Props={level:AccessLevel;duties:WorkDuties|null;userId?:string;choice:WorkDutyChoice};
const LEVELS=Object.entries(WORK_ROLE_LABELS).map(([value,label])=>({value,label}));
const namesOf=(duties:WorkDuties,ids:string[])=>ids.map(id=>duties.departments.find(item=>item.id===id)?.name).filter(Boolean).join('、');
const peopleOf=(duties:WorkDuties,ids:string[])=>ids.length>2?duties.people[ids[0]]?.name+'等 '+ids.length+' 人':ids.map(id=>duties.people[id]?.name).filter(Boolean).join('、');
/** 团队工作的层级，系统管理员也要选。 */
export function WorkLevelMenu({level,onSelect}:{level:AccessLevel;onSelect:(level:AccessLevel)=>void}) {
  return <WorkbenchOptionMenu label="团队工作权限" side="right" value={String(level)} options={LEVELS} onSelect={value=>onSelect(Number(value) as AccessLevel)}/>;
}
/** 名称下面的一行小字：管到哪里，是识别的还是手动选的。 */
export function workRange({level,duties,userId,choice}:Props) {
  if(level===2)return '只看自己的任务';
  const own=userId?duties?.people[userId]:undefined;
  if(!duties||!own)return userId?'':'账号建好后，再选管哪些部门';
  const picked=choice.departments.length>0||level===3&&choice.members.length>0,source=' · '+(picked?'手动选择':'按通讯录识别');
  const ids=choice.departments.length?choice.departments:level===4?own.range:own.leads;
  if(level===4)return ids.length?'只看 '+namesOf(duties,ids)+source:'看全公司，能指派和验收';
  const team=choice.members.length?choice.members:own.followers,below=duties.departments.some(item=>item.parent_id&&ids.includes(item.parent_id));
  const inside=(id:string|null):boolean=>!!id&&(ids.includes(id)||inside(duties.departments.find(item=>item.id===id)?.parent_id??null));
  // 管着自己整个部门的，直属下级本来就在里面，不用再说一遍。
  const parts=[ids.length?namesOf(duties,ids)+(below?'和下属部门':''):'',team.length&&!inside(own.department)?team.length+' 位组员':''].filter(Boolean);
  return parts.length?'管 '+parts.join('、')+source:'通讯录里看不出管谁，请在下面选';
}
type DutyOption={id:string;name:string;parent?:string|null};
/** 选部门或组员：搜索在最上面，第一项是「按通讯录识别」，部门按层级展开。选了上级，下属部门就都算在内。 */
function DutyMenu({label,options,chosen,found,none,display,onChange}:{label:string;options:DutyOption[];chosen:string[];found:string;none:string;display:string;onChange:(ids:string[])=>void}) {
  const [query,setQuery]=useState(''),[open,setOpen]=useState<string[]>([]),word=query.trim().toLowerCase();
  const above=(id:string):string[]=>{const parent=options.find(item=>item.id===id)?.parent;return parent?[parent,...above(parent)]:[];};
  const kids=(id:string|null)=>options.filter(item=>(item.parent??null)===id);
  // 打开时露出已选的，其余收起；最上面一层总是展开。
  const start=()=>{setQuery('');setOpen([...kids(null).map(item=>item.id),...chosen.flatMap(above)]);};
  const fold=(id:string)=>setOpen(open.includes(id)?open.filter(item=>item!==id):[...open,id]);
  const pick=(id:string)=>onChange(chosen.includes(id)?chosen.filter(item=>item!==id):[...chosen.filter(item=>!above(item).includes(id)),id]);
  const row=(item:DutyOption,depth:number):ReactNode=>{
    const on=chosen.includes(item.id),covered=!on&&above(item.id).some(id=>chosen.includes(id)),below=word?[]:kids(item.id),opened=open.includes(item.id);
    const note=word?above(item.id).reverse().map(id=>options.find(other=>other.id===id)?.name).slice(-2).join(' / '):'';
    return <Fragment key={item.id}><div className="duty-row" style={depth?{paddingInlineStart:'calc('+depth+' * var(--space-4))'}:undefined}>
      {below.length?<button type="button" className="duty-row__fold" aria-expanded={opened} aria-label={(opened?'收起':'展开')+item.name} onClick={()=>fold(item.id)}><ChevronRight size={14}/></button>:<i/>}
      <button type="button" data-option={item.id} aria-pressed={on||covered} aria-disabled={covered||undefined} title={covered?'选了上级部门，已经包含':undefined} onClick={()=>{if(!covered)pick(item.id);}}
        onKeyDown={event=>{if(below.length&&event.key===(opened?'ArrowLeft':'ArrowRight')){event.preventDefault();event.stopPropagation();fold(item.id);}}}><span>{item.name}{note&&<small>{note}</small>}</span>{(on||covered)&&<Check size={14}/>}</button>
    </div>{opened&&below.map(child=>row(child,depth+1))}</Fragment>;
  };
  const shown=word?options.filter(item=>item.name.toLowerCase().includes(word)):kids(null);
  return <WorkbenchOptionMenu label={label} side="right" className="duty-menu" value="" options={[]} onSelect={()=>{}} onOpen={start} keepOpenOnContentChange display={chosen.length?display:found?'按通讯录识别':none}>
    {options.length>8&&<div className="duty-menu__search"><SearchField label={options.some(item=>item.parent)?'搜索部门':'搜索姓名'} value={query} onValue={setQuery} className="search-field--compact"/></div>}
    {!word&&<div className="duty-row duty-row--auto"><button type="button" data-option="auto" aria-pressed={!chosen.length} onClick={()=>onChange([])}><span>按通讯录识别<small>{found||(none==='全公司'?'没有限定范围，看全公司':'通讯录里没有登记')}</small></span>{!chosen.length&&<Check size={14}/>}</button></div>}
    {shown.map(item=>row(item,0))}
    {!shown.length&&<EmptyState inline icon={SearchX} title={word?'没有找到':'同部门没有可选的人'}/>}
  </WorkbenchOptionMenu>;
}
/** 中层管哪些部门、哪些组员，高层看哪些范围；都不选就按通讯录识别。 */
export const hasWorkDuties=({level,duties,userId}:Props)=>level>2&&!!userId&&!!duties?.people[userId];
export function WorkDutyRow({level,duties,userId,choice,onChange}:Props&{onChange:(choice:WorkDutyChoice)=>void}) {
  const own=userId?duties?.people[userId]:undefined;
  if(level<3||!duties||!own)return null;
  const row=(key:'departments'|'members',label:string,options:DutyOption[],found:string,none:string,display:string)=><div className="permission-toggle-row work-duty-row"><span>{label}</span>
    <DutyMenu label={label} options={options} chosen={choice[key]} found={found} none={none} display={display} onChange={ids=>onChange({...choice,[key]:ids})}/></div>;
  const mates=Object.entries(duties.people).filter(([id,person])=>id!==userId&&person.enabled&&own.department&&person.department===own.department).map(([id,person])=>({id,name:person.name}));
  return <>{row('departments',level===4?'看哪些范围':'管哪些部门',duties.departments.map(item=>({id:item.id,name:item.name,parent:item.parent_id})),namesOf(duties,level===4?own.range:own.leads),level===4?'全公司':'未指定',namesOf(duties,choice.departments))}
    {level===3&&row('members','管哪些组员',mates,peopleOf(duties,own.followers),'未指定',peopleOf(duties,choice.members))}</>;
}
