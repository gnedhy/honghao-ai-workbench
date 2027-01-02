import {useState,type CSSProperties,type ReactNode} from 'react';
import {Award,Brain,Check,ChevronRight,Database,Folder,MessageCircle,Network,Search,ThumbsUp,UsersRound,X,Zap,type LucideIcon} from '../icons';
import {WORK_ROLE_LABELS,type AccessLevel,type AccessScope,type AdminModuleSettings,type ManagedUser,type ModuleId,type ModuleStatus,type WorkbenchId,type WorkDuties,type WorkDutyChoice} from '../types';
import {AIRESULTS_ROLES,KNOWLEDGE_ROLES,ROLE_TABLES,hasAccess,setAccess,workRange,type AccessDraft,type RoleTable} from './access';
import {Dialog,Seg} from './frame';
import {Picks,Toggle} from './ui';

/** 名称旁边的问号：各级能做什么。 */
function RoleHelp({table}:{table:RoleTable}) {
  const [open,setOpen]=useState(false);
  return <><button type="button" className="sx-hint pe-help" aria-label={`查看${table.title}各级权限`} onClick={()=>setOpen(true)}>?</button>
    {open&&<Dialog title={`${table.title}各级权限`} width={440} onClose={()=>setOpen(false)} acts={<button type="button" className="sx-btn" onClick={()=>setOpen(false)}>关闭</button>}><table className="pe-table"><thead><tr><th/>{table.roles.map(role=><th key={role} scope="col">{role}</th>)}</tr></thead>
      <tbody>{table.rows.map(([name,rule])=><tr key={name}><th scope="row">{name}</th>{table.roles.map((role,index)=><td key={role}>{(typeof rule==='string'?rule[index]==='1':index+2>=rule)?<Check size={18} role="img" aria-label="可以"/>:<span aria-label="不可以">—</span>}</td>)}</tr>)}</tbody></table>{table.note&&<p className="pe-note">{table.note}</p>}</Dialog>}</>;
}
const NOTES:Record<'knowledge'|'airesults',Record<AccessLevel,string>>={
  knowledge:{2:'可查看公司和本部门的知识',3:'可修改所负责部门的知识',4:'可查看和修改全部知识'},
  airesults:{2:'可提报成果、查看获奖案例',3:'可查看全部提报并评分',4:'可公布评审结果、设置期次'},
};

/** 一个人能用什么：功能、连接器，和要选级别的三项。 */
export function Access({user,draft,onDraft,modules,settings,ready,duties,duty,onDuty,busy}:{
  user:ManagedUser;draft:AccessDraft;onDraft:(change:(draft:AccessDraft)=>AccessDraft)=>void;modules:ModuleStatus[];settings:AdminModuleSettings;ready:boolean;
  duties:WorkDuties|null;duty:WorkDutyChoice;onDuty:(duty:WorkDutyChoice)=>void;busy:boolean;
}) {
  const [ranging,setRanging]=useState(false),levels=draft.scope_levels,admin=draft.is_system_admin;
  const active=(id:ModuleId)=>modules.some(item=>item.id===id&&item.mode==='active');
  const level=(scope:AccessScope,value:AccessLevel|null)=>onDraft(current=>({...current,scope_levels:setAccess(current.scope_levels,scope,value)}));
  const tile=(scope:'chat'|'tasks'|'library'|'skills'|'crm'|'mes',name:string,Icon:LucideIcon)=>{
    const service=scope==='crm'||scope==='mes',on=scope==='chat'?draft.ai_enabled:hasAccess(levels,scope),noChat=scope!=='chat'&&!draft.ai_enabled;
    const running=(scope==='tasks'||active('chat'))&&active(service?'mcp':scope as ModuleId)&&(scope!=='skills'&&!service||active('plugins'));
    if(ready&&!running&&!on)return null;
    const note=!ready?'功能开关状态未读取':!running?'功能开关中未开启':noChat?'需先开通聊天':'';
    return <div key={scope} className="pe-tile"><Icon size={20} aria-hidden="true"/><span>{name}{note&&<small>{note}</small>}</span><Toggle label={name} on={on&&!noChat} disabled={busy||noChat} onChange={()=>scope==='chat'?onDraft(current=>({...current,ai_enabled:!current.ai_enabled})):level(scope,on?null:2)}/></div>;
  };
  const line=(id:string,name:string,Icon:LucideIcon,table:RoleTable,note:ReactNode,on:boolean,roles:Record<AccessLevel,string>,now:AccessLevel,fixed:boolean,pick:(level:AccessLevel)=>void,flip:(()=>void)|null)=><div key={id} className="pe-level"><Icon size={20} aria-hidden="true"/><div><div className="pe-name">{name}<RoleHelp table={table}/></div><small>{note}</small></div>
    {fixed?<em>{roles[4]}</em>:on&&<Seg label={`${name}的级别`} value={String(now)} disabled={busy} items={Object.entries(roles).map(([value,label])=>({id:value,label}))} onChange={value=>pick(Number(value) as AccessLevel)}/>}
    {flip&&<Toggle label={name} on={on} disabled={busy} onChange={flip}/>}</div>;
  const knowledge=ready&&active('knowledge')&&line('knowledge','第二大脑',Brain,ROLE_TABLES.knowledge,admin?'管理员均可使用':levels.knowledge?NOTES.knowledge[levels.knowledge]:'未开通',!!levels.knowledge,KNOWLEDGE_ROLES,levels.knowledge??2,admin,value=>level('knowledge',value),admin?null:()=>level('knowledge',levels.knowledge?null:2));
  const app=(id:'airesults'|'workmanagement',name:string,Icon:LucideIcon)=>{
    const mode=active('workbench')?settings.workbenches.find(item=>item.id===id)?.current_mode??'off':'off';
    if(ready&&mode==='off')return null;
    const on=!draft.disabled_workbenches.includes(id)&&(admin||!!levels[id]),work=id==='workmanagement',now=levels[id]??2;
    const flip=()=>onDraft(current=>{
      // 团队工作第一次打开，按通讯录的职位先带出层级；AI成果共享先给提报
      const scope_levels=!on&&!current.scope_levels[id]&&(work||!current.is_system_admin)?{...current.scope_levels,[id]:work?duties?.people[user.id]?.suggested??2:2 as AccessLevel}:current.scope_levels;
      return {...current,scope_levels,disabled_workbenches:on?[...current.disabled_workbenches,id].sort() as WorkbenchId[]:current.disabled_workbenches.filter(item=>item!==id)};
    });
    const note=!ready?'功能开关状态未读取':!on?'未开通':work?<><span>{workRange(now,duties,user.id,duty)}</span>{now>2&&duties?.people[user.id]&&<button type="button" disabled={busy} onClick={()=>setRanging(true)}>调整范围</button>}</>:admin?'管理员均可使用':`${mode==='prototype'?'试用版，':''}${NOTES.airesults[now]}`;
    return line(id,name,Icon,ROLE_TABLES[id],note,on,work?WORK_ROLE_LABELS:AIRESULTS_ROLES,now,on&&!work&&admin,value=>{level(id,value);if(work&&value!==now)onDuty({departments:[],members:[]});},flip);
  };
  const some=(...rows:ReactNode[])=>rows.some(Boolean),features=[tile('chat','聊天',MessageCircle),tile('tasks','AI工作',Zap),tile('library','资料库',Folder),tile('skills','技能',Award)],links=[tile('crm','客户管理',UsersRound),tile('mes','生产系统',Database)],leveled=[knowledge,app('workmanagement','团队工作',Network),app('airesults','AI成果共享',ThumbsUp)];
  return <>{some(...features)&&<section className="pe-group-two" aria-label="功能"><h4>功能</h4>{features}</section>}
    {some(...links)&&<section className="pe-group-two" aria-label="连接器"><h4>连接器</h4>{links}</section>}
    {some(...leveled)&&<section aria-label="按级别"><h4>按级别</h4>{leveled}</section>}
    {ranging&&duties&&<Range name={user.display_name} level={levels.workmanagement??2} userId={user.id} duties={duties} duty={duty} onDuty={onDuty} onClose={()=>setRanging(false)}/>}</>;
}

/** 管哪些部门、哪些组员：不选就按通讯录来。选了上级，下面的部门就都算在内。 */
function Range({name,level,userId,duties,duty:before,onDuty,onClose}:{name:string;level:AccessLevel;userId:string;duties:WorkDuties;duty:WorkDutyChoice;onDuty:(duty:WorkDutyChoice)=>void;onClose:()=>void}) {
  const own=duties.people[userId],all=duties.departments,[duty,setDuty]=useState(before),[query,setQuery]=useState('');
  const above=(id:string):string[]=>{const parent=all.find(item=>item.id===id)?.parent_id;return parent?[parent,...above(parent)]:[];},kids=(id:string|null)=>all.filter(item=>(item.parent_id??null)===id);
  const [open,setOpen]=useState(()=>new Set([...kids(null).map(item=>item.id),...duty.departments.flatMap(above)])),word=query.trim().toLocaleLowerCase();
  const pick=(id:string)=>setDuty({...duty,departments:duty.departments.includes(id)?duty.departments.filter(item=>item!==id):[...duty.departments.filter(item=>!above(item).includes(id)),id]});
  const row=(item:typeof all[number],depth:number):ReactNode=>{
    const on=duty.departments.includes(item.id),covered=!on&&above(item.id).some(id=>duty.departments.includes(id)),below=word?[]:kids(item.id),shown=open.has(item.id);
    return <li key={item.id}><div style={{'--level':depth} as CSSProperties}>{below.length?<button type="button" aria-expanded={shown} aria-label={`${shown?'收起':'展开'}${item.name}`} onClick={()=>setOpen(current=>{const next=new Set(current);if(!next.delete(item.id))next.add(item.id);return next;})}><ChevronRight size={16}/></button>:<i/>}
      <button type="button" aria-pressed={on||covered} aria-disabled={covered||undefined} onClick={()=>{if(!covered)pick(item.id);}}><span>{item.name}{covered?<small>已包含在上级部门中</small>:word&&<small>{above(item.id).reverse().map(id=>all.find(other=>other.id===id)?.name).slice(-2).join(' / ')}</small>}</span>{(on||covered)&&<Check size={18}/>}</button></div>{shown&&below.length>0&&<ul>{below.map(child=>row(child,depth+1))}</ul>}</li>;
  };
  const rows=word?all.filter(item=>item.name.toLocaleLowerCase().includes(word)):kids(null),found=(level===4?own.range:own.leads).map(id=>all.find(item=>item.id===id)?.name).filter(Boolean).join('、');
  const mates=Object.entries(duties.people).filter(([id,person])=>id!==userId&&person.enabled&&own.department&&person.department===own.department),team=own.followers.map(id=>duties.people[id]?.name).filter(Boolean);
  return <Dialog title={`${name}的${level===4?'查看':'管理'}范围`} onClose={onClose} acts={<><button type="button" className="sx-btn" onClick={onClose}>取消</button><button type="button" className="sx-btn is-main" onClick={()=>{onDuty(duty);onClose();}}>完成</button></>}>
    {all.length>8&&<Find label="搜索部门" value={query} onChange={setQuery}/>}
    <div className="pe-auto"><Picks label="范围来源" items={[{id:'auto',label:'按通讯录',on:!duty.departments.length}]} onToggle={()=>setDuty({...duty,departments:[]})}/><small>{found?`通讯录中：${found}`:level===4?'通讯录中未限定，可查看全公司':'通讯录中未登记'}</small></div>
    {rows.length?<ul className="pe-range">{rows.map(item=>row(item,0))}</ul>:<p className="pe-note">未找到该部门</p>}
    {level===3&&<><h4>管理的组员</h4><Picks label="组员" items={[{id:'auto',label:'按通讯录',on:!duty.members.length},...mates.map(([id,person])=>({id,label:person.name,on:duty.members.includes(id)}))]} onToggle={id=>setDuty({...duty,members:id==='auto'?[]:duty.members.includes(id)?duty.members.filter(item=>item!==id):[...duty.members,id]})}/>
      <p className="pe-note">{team.length?`通讯录中：${team.length>3?`${team.slice(0,3).join('、')}等 ${team.length} 人`:team.join('、')}`:'通讯录中未登记下级'}{mates.length?'':'，同部门没有可选的成员'}</p></>}
  </Dialog>;
}
export const Find=({label,value,onChange,focus}:{label:string;value:string;onChange:(value:string)=>void;focus?:boolean})=><div className="pe-find"><Search size={18} aria-hidden="true"/><input type="search" autoFocus={focus} aria-label={label} placeholder={label} value={value} onChange={event=>onChange(event.target.value)}/>{value&&<button type="button" aria-label="清空搜索" onClick={()=>onChange('')}><X size={16}/></button>}</div>;
