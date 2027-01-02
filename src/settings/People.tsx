import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {deleteDepartment,fetchWorkDuties,saveDepartment,syncDirectory,type WorkDuties} from '../api';
import {MoreMenu,PillMenu} from '../components/MoreMenu';
import {useSheetMode} from '../components/sheet';
import {UserAvatar} from '../components/UserAvatar';
import {formatDateTime} from '../formatDateTime';
import {Bell,ChevronRight,Pencil,Plus,RotateCw,Search,User,X} from '../icons';
import type {CurrentUser,ModuleStatus,OrganizationDepartment,WorkbenchStatus} from '../types';
import {departmentPath,subtree} from './access';
import type {Admin} from './admin';
import {Dialog,Extra,None,Seg,Sure,Tools,Warn} from './frame';
import {branchesOf,GAP,NOWHERE,UNBOUND,type Branch,type Filter,type Line} from './peopleTree';
import {Member,Person,type Held} from './Person';
import {reasonOf,say,sayBad} from './stack';
import {useStack} from './ui';
import {useWorkNotices,WorkNoticesDialog} from './WorkNotices';
import './people.css';

const syncedAt=(value:string)=>{const text=formatDateTime(value),day=formatDateTime(new Date()).slice(0,10);return text.startsWith(day)?`今天${text.slice(10)}`:text.slice(5);};
export const STALE='名单未能刷新，请重新打开设置';
const isMember=(key:string)=>key.startsWith('m:');

/** 用户和权限：左边按部门找人，右边改这个人能用什么；手机先看名单再点进去。 */
export function People({admin,me,modules,modulesReady,workbenchStatuses}:{admin:Admin;me:CurrentUser;modules:ModuleStatus[];modulesReady:boolean;workbenchStatuses:WorkbenchStatus[]}) {
  const {top,push,pop,busy,setBusy,leave}=useStack(),phone=useSheetMode(),{users,departments,directory,refresh}=admin,managed=!!directory?.managed;
  const [duties,setDuties]=useState<WorkDuties|null>(null),[filter,setFilter]=useState<Filter>('on'),[query,setQuery]=useState(''),[opened,setOpened]=useState<Record<string,boolean>>({}),[picked,setPicked]=useState<string|null>(null);
  const [editing,setEditing]=useState<{id:string|null;parent:string|null}|null>(null),[removing,setRemoving]=useState<OrganizationDepartment|null>(null),[telling,setTelling]=useState(false),notices=useWorkNotices(),sync=useSync(admin);
  // 团队工作没启用时读不到，管理范围那一行就不出现
  useEffect(()=>{void fetchWorkDuties().then(setDuties).catch(()=>setDuties(null));},[users]);
  const roots=departments.filter(item=>!item.parent_id),root=roots.length===1?roots[0].name+GAP:'',shortPath=useCallback((path:string)=>root&&path.startsWith(root)?path.slice(root.length):path,[root]);
  const lines=useMemo<Line[]>(()=>{
    const jobs=new Map((directory?.members??[]).map(item=>[item.userid,item.job_title??'']));
    return [...users.map<Line>(user=>({key:user.id,name:user.display_name,avatar_id:user.avatar_id,job:(user.wecom_userid&&jobs.get(user.wecom_userid))||(user.left_directory&&!user.is_active?'已离开通讯录':managed&&!user.wecom_userid?`账号 ${user.username}`:''),kind:user.is_active?'on':'off',words:user.username,tags:[user.is_system_admin&&'管理员',user.is_ai&&'AI'].filter((tag):tag is string=>!!tag),
      group:managed&&user.is_active&&!user.wecom_userid&&!(user.is_ai&&user.primary_department_id)?UNBOUND:shortPath(departmentPath(departments,user.primary_department_id))||NOWHERE})),
      ...(managed?directory!.members.filter(item=>!item.account_id).map<Line>(item=>({key:`m:${item.userid}`,name:item.name,job:item.job_title??'',kind:'none',words:item.userid,tags:[],group:shortPath(item.department)||NOWHERE})):[])];
  },[users,departments,directory,managed,shortPath]);
  const tree=useMemo(()=>branchesOf(lines.filter(line=>line.kind===filter),[{path:UNBOUND},...departments.map(item=>({path:shortPath(departmentPath(departments,item.id)),id:item.id})),{path:NOWHERE}],!managed),[lines,filter,departments,managed,shortPath]);
  // 刚打开时先看第一个部门里的第一个人
  const first=useMemo(()=>{const find=(rows:Branch[]):Line|undefined=>{for(const row of rows){const hit=row.people[0]??find(row.below);if(hit)return hit;}};return find(tree.filter(row=>row.path!==UNBOUND))??find(tree);},[tree]);
  const parents=(path:string)=>path.split(GAP).map((_,at,all)=>all.slice(0,at+1).join(GAP));
  const show=(key:string,group:string)=>{setPicked(key);setOpened(current=>({...current,...Object.fromEntries(parents(group).map(path=>[path,true]))}));};
  // 窗口变窄或变宽：还看着刚才那个人，没保存的改动也在
  const held=useRef<Held|null>(null),wide=useRef(phone);
  useLayoutEffect(()=>{
    if(wide.current===phone)return;wide.current=phone;
    const line=lines.find(item=>item.key===(phone?picked:top?.arg));if(!line)return;
    if(phone)push({id:'person',title:line.name,arg:line.key});else{pop(true);show(line.key,line.group);}
  });
  if(!directory)return null;
  const current=phone?top?.arg:picked??first?.key,user=users.find(item=>item.id===current),member=current&&isMember(current)?directory.members.find(item=>item.userid===current.slice(2)&&!item.account_id):undefined;
  const became=(id:string,group:string)=>{setFilter('on');show(id,group);};
  const detail=user?<Person key={user.id} user={user} {...{admin,me,modules,modulesReady,workbenchStatuses,duties,shortPath,phone,held}} onDuties={setDuties}/>
    :member?<Member key={member.userid} member={member} admin={admin} shortPath={shortPath} phone={phone} onOpened={id=>became(id,shortPath(member.department)||NOWHERE)}/>:null;
  if(phone&&top?.arg)return detail;

  const word=query.trim().toLocaleLowerCase(),count=(kind:Filter)=>lines.filter(line=>line.kind===kind).length;
  const open=(line:Line)=>phone?push({id:'person',title:line.name,arg:line.key}):leave(()=>show(line.key,line.group));
  const person=(line:Line,level=0)=><button key={line.key} type="button" className="pe-person" style={{'--level':level} as CSSProperties} aria-current={!phone&&line.key===current||undefined} onClick={()=>open(line)}><UserAvatar user={{id:line.key,display_name:line.name,avatar_id:line.avatar_id}} className="sx-face"/><span><b>{line.name}{line.tags.map(tag=><i key={tag} className="pe-tag">{tag}</i>)}</b><small>{[line.job,word&&(line.kind==='none'?'未开通':line.kind==='off'?'已停用':'')].filter(Boolean).join(' · ')}</small></span>{phone&&<ChevronRight size={16} aria-hidden="true"/>}</button>;
  const menu=(branch:Branch)=>{
    const item=managed?undefined:departments.find(row=>row.id===branch.id);if(!item)return null;
    return <MoreMenu label={`${branch.name}更多操作`} align="r" disabled={busy} options={[{value:'add',label:'新建下级部门',icon:<Plus size={18}/>},{value:'edit',label:'编辑部门',icon:<Pencil size={18}/>},{value:'cut',label:'删除部门',icon:<X size={18}/>}]}
      onSelect={value=>{if(value==='add')setEditing({id:null,parent:item.id});else if(value==='edit')setEditing({id:item.id,parent:item.parent_id});else if(users.some(row=>row.primary_department_id&&subtree(departments,item.id).has(row.primary_department_id)))sayBad('该部门还有成员，请先调整成员的部门');else if(departments.some(row=>row.parent_id===item.id))sayBad('该部门还有下级部门，请先删除下级部门');else setRemoving(item);}}/>;
  };
  const auto=new Set(first?parents(first.group):[]);
  const branch=(item:Branch,level:number):ReactNode=>{
    const shown=opened[item.path]??auto.has(item.path);
    return <section key={item.path}><div className="pe-branch" style={{'--level':level} as CSSProperties}><button type="button" aria-expanded={shown} onClick={()=>setOpened({...opened,[item.path]:!shown})}><ChevronRight size={16} aria-hidden="true"/><span>{item.name}</span><em>{item.count}</em></button>{menu(item)}</div>
      <div className="ui-collapse" data-open={shown} inert={!shown}><div>{(shown||item.path in opened)&&<>{item.people.map(line=>person(line,level))}{item.below.map(child=>branch(child,level+1))}{!item.people.length&&!item.below.length&&<small className="pe-empty">暂无成员</small>}</>}</div></div></section>;
  };
  const found=new Map<string,Line[]>();
  if(word)for(const line of lines)if(`${line.name} ${line.job} ${line.group} ${line.words}`.toLocaleLowerCase().includes(word))found.set(line.group,[...(found.get(line.group)??[]),line]);
  const filters=[{id:'on' as const,label:managed?'已开通':'使用中'},...(managed?[{id:'none' as const,label:'未开通'}]:[]),{id:'off' as const,label:'已停用'}].map(item=>({...item,label:<>{item.label}<em>{count(item.id)}</em></>}));
  const source=!directory.configured?directory.managed?'企业微信设置已移除，名单为上次同步的结果':'未接入企业微信，部门和人员在此管理':sync.syncing?'正在同步':directory.last_success_at?`${syncedAt(directory.last_success_at)} 已同步`:'尚未同步';
  const side=<div className="pe-side"><div className="pe-find"><Search size={18} aria-hidden="true"/><input type="search" aria-label="搜索姓名、职位或部门" placeholder="搜索姓名、职位或部门" value={query} onChange={event=>setQuery(event.target.value)}/>{query?<button type="button" aria-label="清空搜索" onClick={()=>setQuery('')}><X size={16}/></button>:!managed&&<button type="button" aria-label="新建部门" title="新建部门" disabled={busy} onClick={()=>setEditing({id:null,parent:null})}><Plus size={18}/></button>}</div>
    {!word&&<Seg label="账号状态" value={filters.some(item=>item.id===filter)?filter:'on'} items={filters} onChange={next=>leave(()=>{setFilter(next);setPicked(null);})}/>}
    <div className="pe-tree">{word?found.size?[...found].map(([group,people])=><section key={group}><small className="pe-group">{group}</small>{people.map(line=>person(line))}</section>):<None icon={Search} title={`未找到「${query.trim()}」`} note="可更换姓名或部门后再搜索"/>
      :tree.length?tree.map(item=>branch(item,0)):<None icon={User} title={filter==='none'?'通讯录成员均已开通':filter==='off'?'没有已停用的账号':'暂无账号'}/>}</div></div>;
  return <div className="sx-page sx-page--fill">
    <Extra>{lines.length} 人</Extra>
    <Tools>{phone?<MoreMenu label="更多" align="r" options={[...(directory.configured?[{value:'sync',label:'同步通讯录',description:source,icon:<RotateCw size={18}/>}]:[]),...(notices.state?[{value:'notices',label:'团队工作通知',icon:<Bell size={18}/>}]:[]),...(!managed?[{value:'add',label:'新建部门',icon:<Plus size={18}/>}]:[])]} onSelect={value=>value==='sync'?void sync.run(false):value==='notices'?setTelling(true):setEditing({id:null,parent:null})}/>
      :<><small>{source}</small>{directory.configured&&<button type="button" className="sx-icon" aria-label="立即同步" title={`立即同步，通讯录共 ${directory.member_count} 人、${directory.department_count} 个部门`} disabled={busy} onClick={()=>void sync.run(false)}><RotateCw size={18} className={sync.syncing?'sx-spin':''}/></button>}{notices.state&&<button type="button" className="sx-btn" onClick={()=>setTelling(true)}>团队工作通知</button>}</>}</Tools>
    {sync.warning}
    {phone?side:<div className="sx-card pe">{side}<div className="pe-main">{detail??<None icon={User} title="选择一位成员" note="在左侧选择后，可在此设置权限"/>}</div></div>}
    {sync.dialog}
    {telling&&<WorkNoticesDialog {...notices} onClose={()=>setTelling(false)}/>}
    {editing&&<DepartmentDialog {...editing} departments={departments} busy={busy} onClose={()=>setEditing(null)} onSave={async(name,parent)=>{
      setBusy(true);
      try{await saveDepartment({name,parent_id:parent},editing.id??undefined);say(editing.id?'部门已更新':'部门已创建');setEditing(null);await refresh().catch(()=>sayBad(STALE));return '';}catch(reason){return reasonOf(reason,'未能保存，请重试');}finally{setBusy(false);}
    }}/>}
    {removing&&<Sure title={`删除「${removing.name}」？`} note="该部门没有成员和下级部门，删除不影响任何人的权限。" yes="删除" busy={busy} onClose={()=>setRemoving(null)} onYes={()=>void (async()=>{
      setBusy(true);
      try{await deleteDepartment(removing.id);setRemoving(null);say('部门已删除');await refresh().catch(()=>sayBad(STALE));}catch(reason){sayBad(reasonOf(reason,'未能删除，请重试'));}finally{setBusy(false);}
    })()}/>}
  </div>;
}

/** 从企业微信通讯录同步；会停用不少人时先问一句。 */
function useSync({directory,refresh}:Admin) {
  const {setBusy}=useStack(),[syncing,setSyncing]=useState(false),[leaving,setLeaving]=useState<string[]|null>(null),[error,setError]=useState('');
  const run=async(sure:boolean)=>{
    if(syncing)return;
    setSyncing(true);setBusy(true);setError('');
    try{
      const result=await syncDirectory(sure);
      if('names' in result){setLeaving(result.names);return;}
      setLeaving(null);const last=result.status.last_run;
      await refresh().catch(()=>sayBad(`同步已完成，${STALE}`));
      say(`同步已完成${last?.disabled_count?`，停用 ${last.disabled_count} 个账号`:''}${last?.restored_count?`，恢复 ${last.restored_count} 个账号`:''}`);
    }catch(reason){setLeaving(null);setError(reasonOf(reason,'未能同步，请稍后重试'));}finally{setSyncing(false);setBusy(false);}
  };
  const last=directory?.configured?directory.last_run:null,failed=error||(last?.status==='failed'?last.error:'');
  const warning=failed?<Warn action="重新同步" onAction={()=>void run(false)}>最近一次同步未完成：{failed}{/[。！]$/.test(failed??'')?'':'。'}{directory?.last_success_at&&'当前名单为上次同步的结果。'}</Warn>
    :last?.status==='needs_confirmation'&&!leaving?<Warn action="查看名单" onAction={()=>void run(false)}>自动同步发现较多成员已离开通讯录，已暂停，请确认后继续。</Warn>:null;
  const dialog=leaving&&<Sure title={`同步会停用 ${leaving.length} 个账号`} yes="确认同步" no="暂不同步" busy={syncing} onClose={()=>setLeaving(null)} onYes={()=>void run(true)}
    note={<>{leaving.slice(0,12).join('、')}{leaving.length>12?` 等 ${leaving.length} 人`:''} 已不在通讯录或应用可见范围内。停用后无法登录，资料保留，重新加入通讯录后自动恢复。<br/>如果可见范围设置有误，请先在企业微信后台调整。</>}/>;
  return {run,syncing,warning,dialog};
}

function DepartmentDialog({id,parent,departments,busy,onSave,onClose}:{id:string|null;parent:string|null;departments:OrganizationDepartment[];busy:boolean;onSave:(name:string,parent:string|null)=>Promise<string>;onClose:()=>void}) {
  const current=departments.find(item=>item.id===id),[name,setName]=useState(current?.name??''),[above,setAbove]=useState(parent),[error,setError]=useState(''),own=id?subtree(departments,id):new Set<string>();
  const same=name.trim()===(current?.name??'')&&above===parent,save=()=>{if(name.trim()&&!same){setError('');void onSave(name.trim(),above).then(setError);}};
  return <Dialog title={id?'编辑部门':'新建部门'} width={360} busy={busy} onClose={onClose} acts={<><button type="button" className="sx-btn" disabled={busy} onClick={onClose}>取消</button><button type="button" className="sx-btn is-main" disabled={busy||!name.trim()||same} onClick={save}>{busy?'正在保存':'保存'}</button></>}>
    <form className="pe-form" onSubmit={event=>{event.preventDefault();save();}}><label><span>部门名称</span><input className="text-input" maxLength={100} disabled={busy} value={name} onChange={event=>setName(event.target.value)}/></label>
      <div><span>上级部门</span><PillMenu label="上级部门" align="r" text={departmentPath(departments,above)||'无'} value={above??''} disabled={busy} options={[{value:'',label:'无'},...departments.filter(item=>!own.has(item.id)).map(item=>({value:item.id,label:departmentPath(departments,item.id)}))]} onSelect={value=>setAbove(value||null)}/></div>
      <p>调整部门不影响成员权限。</p>{error&&<p className="pe-error" role="alert">{error}</p>}</form></Dialog>;
}
