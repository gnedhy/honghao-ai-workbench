import {Check} from 'lucide-react';
import {WORK_ROLE_LABELS,type AccessLevel,type WorkDuties,type WorkDutyChoice} from '../types';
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
/** 中层管哪些部门、哪些组员，高层看哪些范围；都不选就按通讯录识别。 */
export const hasWorkDuties=({level,duties,userId}:Props)=>level>2&&!!userId&&!!duties?.people[userId];
export function WorkDutyRow({level,duties,userId,choice,onChange}:Props&{onChange:(choice:WorkDutyChoice)=>void}) {
  const own=userId?duties?.people[userId]:undefined;
  if(level<3||!duties||!own)return null;
  const tree=(parent:string|null,depth:number):{id:string;name:string;depth:number}[]=>duties.departments.filter(item=>item.parent_id===parent).flatMap(item=>[{id:item.id,name:item.name,depth},...tree(item.id,depth+1)]);
  const row=(key:'departments'|'members',label:string,options:{id:string;name:string;depth:number}[],found:string[],nothing:string,display:string)=>{
    const chosen=choice[key],auto=found.length?'按通讯录识别':nothing;
    return <div className="permission-toggle-row work-duty-row"><span>{label}</span><WorkbenchOptionMenu label={label} side="right" value="" options={[]} onSelect={()=>{}} keepOpenOnContentChange display={chosen.length?display:auto}>
      <button type="button" data-option="auto" aria-pressed={!chosen.length} onClick={()=>onChange({...choice,[key]:[]})}>{auto}{!chosen.length&&<Check size={14}/>}</button>
      {options.map(item=>{const on=chosen.includes(item.id);return <button type="button" key={item.id} data-option={item.id} aria-pressed={on} style={item.depth?{paddingInlineStart:'calc(var(--space-2) + '+item.depth+' * var(--space-3))'}:undefined} onClick={()=>onChange({...choice,[key]:on?chosen.filter(id=>id!==item.id):[...chosen,item.id]})}>{item.name}{on&&<Check size={14}/>}</button>;})}
    </WorkbenchOptionMenu></div>;
  };
  const mates=Object.entries(duties.people).filter(([id,person])=>id!==userId&&person.enabled&&own.department&&person.department===own.department).map(([id,person])=>({id,name:person.name,depth:0}));
  return <>{row('departments',level===4?'看哪些范围':'管哪些部门',tree(null,0),level===4?own.range:own.leads,level===4?'全公司':'不选',namesOf(duties,choice.departments))}
    {level===3&&row('members','管哪些组员',mates,own.followers,mates.length?'不选':'同部门没有可选的人',peopleOf(duties,choice.members))}</>;
}
