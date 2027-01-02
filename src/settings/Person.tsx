import {useEffect,useRef,useState,type RefObject} from 'react';
import {bindWecomMember,issueTemporaryPassword,openWecomAccount,reviseAccessNotice,saveWorkDuties,sendAccessNotice,testAccessNotice,updateUser,updateUserProfile,type WorkDuties} from '../api';
import {PillMenu} from '../components/MoreMenu';
import {toast} from '../components/Toaster';
import {UserAvatar} from '../components/UserAvatar';
import {copyText} from '../copyText';
import {Pencil,User} from '../icons';
import type {CurrentUser,DirectoryMember,ManagedUser,ModuleStatus,WorkbenchStatus,WorkDutyChoice} from '../types';
import {accessChanges,departmentPath,noticeFor,workRange,type AccessDraft,type AccessNoticeText} from './access';
import type {Admin} from './admin';
import {Dialog,None,Sure,Warn} from './frame';
import {Access,Find} from './PersonAccess';
import {reasonOf,say,sayBad} from './stack';
import {Toggle,useGuard,useStack} from './ui';

export type PersonProps={admin:Admin;me:CurrentUser;modules:ModuleStatus[];modulesReady:boolean;workbenchStatuses:WorkbenchStatus[];duties:WorkDuties|null;onDuties:(duties:WorkDuties)=>void;shortPath:(path:string)=>string;phone:boolean;held:RefObject<Held|null>};
/** 没保存的改动。窗口宽窄变了会换一种摆法，这一页重新出现时接着改。 */
export type Held={id:string;phone:boolean;draft:AccessDraft;duty:WorkDutyChoice};
const STALE='名单未能刷新，请重新打开设置';
const draftOf=(user:ManagedUser):AccessDraft=>({is_system_admin:user.is_system_admin,ai_enabled:!!user.ai_enabled,scope_levels:user.scope_levels,disabled_workbenches:user.disabled_workbenches??[]});
const tidy=(draft:AccessDraft)=>JSON.stringify([draft.is_system_admin,draft.ai_enabled,Object.entries(draft.scope_levels).sort(),[...draft.disabled_workbenches].sort()]);

/** 一个人：能用什么、怎么登录、停用；保存前先看一眼改了什么。 */
export function Person({user,admin,me,modules,modulesReady,workbenchStatuses,duties,onDuties,shortPath,phone,held}:PersonProps&{user:ManagedUser}) {
  const {busy,setBusy,rename,top}=useStack(),{directory,departments,settings,put,refresh,users}=admin;
  const own=user.id===me.id,managed=!!directory?.managed,locked=user.is_system_admin&&!own&&!me.is_owner,stuck=locked&&(user.is_owner||!user.is_active);
  const savedDuty:WorkDutyChoice={departments:duties?.people[user.id]?.chosen??[],members:duties?.people[user.id]?.members??[]},dutyKey=JSON.stringify(savedDuty);
  const [moved]=useState(()=>held.current?.id===user.id&&held.current.phone!==phone?held.current:null);
  const [draft,setDraft]=useState(()=>moved?.draft??draftOf(user)),[duty,setDuty]=useState(moved?.duty??savedDuty);
  const saved=tidy(draftOf(user)),base=useRef({saved,dutyKey});
  const latest=useRef(user);latest.current=user;
  useEffect(()=>{if(base.current.saved!==saved){base.current.saved=saved;setDraft(draftOf(latest.current));}},[saved]);
  useEffect(()=>{if(base.current.dutyKey!==dutyKey){base.current.dutyKey=dutyKey;setDuty(JSON.parse(dutyKey));}},[dutyKey]);
  const [panel,setPanel]=useState<'name'|'bind'|'copy'|'reset'|'stop'|'confirm'|null>(null),[temporary,setTemporary]=useState(''),working=useRef(false),close=()=>setPanel(null);
  const dutyChanged=JSON.stringify(duty)!==dutyKey,dirty=tidy(draft)!==saved||dutyChanged;
  useEffect(()=>{if(dirty)held.current={id:user.id,phone,draft,duty};else if(held.current?.id===user.id)held.current=null;});
  const discard=()=>{held.current=null;setDraft(draftOf(user));setDuty(savedDuty);};
  useGuard({dirty,busy,discard,text:`对${user.display_name}的权限修改尚未保存，离开后将丢失。`});
  const {changes,kept}=dirty?accessChanges(user,draft,{moduleStatuses:modules,workbenchStatuses,settings,range:dutyChanged?workRange(draft.scope_levels.workmanagement??2,duties,user.id,duty):undefined}):{changes:[],kept:[]},count=Math.max(1,changes.length);
  const run=async(work:()=>Promise<void>,failed:string)=>{
    if(working.current)return false;
    working.current=true;setBusy(true);
    try{await work();return true;}catch(reason){sayBad(reasonOf(reason,failed));return false;}finally{working.current=false;setBusy(false);}
  };
  const again=()=>refresh().catch(()=>sayBad(STALE)),named=(next:ManagedUser)=>{put(next);if(top)rename(next.display_name);};
  const save=(notice:AccessNoticeText|null)=>run(async()=>{
    const role=draft.is_system_admin!==user.is_system_admin,scopes=JSON.stringify(Object.entries(draft.scope_levels).sort())!==JSON.stringify(Object.entries(user.scope_levels).sort()),paused=[...draft.disabled_workbenches].sort().join()!==[...(user.disabled_workbenches??[])].sort().join();
    if(dutyChanged)onDuties(await saveWorkDuties(user.id,duty));
    const next=await updateUser(user.id,{is_system_admin:role?draft.is_system_admin:undefined,ai_enabled:role||draft.ai_enabled!==!!user.ai_enabled?draft.ai_enabled:undefined,scope_levels:role||scopes?draft.scope_levels:undefined,disabled_workbenches:paused?draft.disabled_workbenches:undefined});
    put(next);close();
    if(!notice){say('权限已保存');return;}
    try{await sendAccessNotice(user.id,notice);say('权限已保存，通知已发送');}catch(reason){sayBad(`权限已保存，但通知未能发送：${reasonOf(reason,'请稍后重试')}`);}
  },'未能保存，请重试');
  const setActive=(on:boolean)=>run(async()=>{
    const next=await updateUser(user.id,{is_active:on});put(next);close();
    if(on){say('账号已启用');return;}
    // 管理员的账号停用后，普通管理员自己不能再启用，这时不给撤销
    toast('账号已停用',locked?{}:{action:{label:'撤销',onClick:()=>void updateUser(user.id,{is_active:true}).then(back=>{put(back);say('账号已重新启用');}).catch(reason=>sayBad(reasonOf(reason,'未能启用，请重试')))}});
  },'未能更改，请重试');
  if(!settings||!directory)return null;
  const job=directory.members.find(item=>item.userid===user.wecom_userid)?.job_title,path=shortPath(departmentPath(departments,user.primary_department_id));
  const bindable=managed&&!user.is_ai&&!user.wecom_userid,free=directory.members.filter(item=>!item.account_id),same=(directory.suggestions[user.id]??[]).map(id=>free.find(item=>item.userid===id)).filter((item):item is DirectoryMember=>!!item);
  const bind=(member:DirectoryMember)=>run(async()=>{const next=await bindWecomMember(user.id,member.userid);named(next);close();say('企业微信已绑定');await again();},'未能绑定，请重试');
  const password=directory.configured?user.is_system_admin||user.is_ai:user.source!=='wecom',how=user.wecom_userid?`通过企业微信登录，无需密码${password?`；也可使用账号 ${user.username} 和密码`:''}`:password?`使用账号 ${user.username} 和密码`:'绑定企业微信后方可登录';
  const copyFrom=(from:ManagedUser)=>{
    setDraft(current=>{
      const scope_levels={...current.scope_levels},paused=new Set(current.disabled_workbenches);
      for(const scope of ['tasks','library','plugins','skills','mcp','crm','mes'] as const){if(from.scope_levels[scope])scope_levels[scope]=from.scope_levels[scope];else delete scope_levels[scope];}
      if(!from.scope_levels.knowledge)delete scope_levels.knowledge;else scope_levels.knowledge??=2;
      for(const id of ['airesults','workmanagement'] as const){
        if(from.scope_levels[id]&&!from.disabled_workbenches?.includes(id)){paused.delete(id);scope_levels[id]??=2;}else paused.add(id);
      }
      return {...current,ai_enabled:!!from.ai_enabled,scope_levels,disabled_workbenches:[...paused].sort()};
    });
    close();say(`已参照${from.display_name}设置，保存后生效`);
  };
  const tags=[user.is_system_admin&&'管理员',user.is_ai&&'AI',user.wecom_userid&&'企业微信',password&&!user.wecom_userid&&'账号密码登录',!user.is_active&&(user.left_directory?'已离开通讯录':'已停用')].filter((tag):tag is string=>!!tag),about=[job,path||'未分配部门'].filter(Boolean).join(' · '),copy=<button type="button" className="sx-btn" disabled={busy} onClick={()=>setPanel('copy')}>参照他人设置</button>;
  const pen=!(managed&&user.wecom_userid)&&<button type="button" className="sx-icon pe-pen" aria-label={managed&&!user.is_ai?'编辑姓名':'编辑姓名和部门'} title={managed&&!user.is_ai?'编辑姓名':'编辑姓名和部门'} disabled={busy} onClick={()=>setPanel('name')}><Pencil size={16}/></button>;
  return <div className="pe-detail">
    <header>{phone?<small>{[about,...tags].join(' · ')}{pen}</small>:<div><h3>{user.display_name}{pen}{tags.map(tag=><i key={tag} className="pe-tag">{tag}</i>)}</h3><small>{about}</small></div>}{copy}</header>
    <div className="pe-body">
      {bindable&&<section className="pe-lines" aria-label="绑定企业微信"><h4>绑定企业微信</h4>{same.map(item=><div key={item.userid}><UserAvatar user={{id:item.userid,display_name:item.name}} className="sx-face"/><p>{item.name}<small>通讯录中有同名成员，{shortPath(item.department)||'未分配部门'}</small></p><button type="button" className="sx-btn is-main" disabled={busy||locked} onClick={()=>void bind(item)}>绑定</button></div>)}
        <div><p>{same.length?'不是同一人？':'从通讯录中选择'}<small>{user.is_system_admin?'绑定后可从企业微信直接登录，账号和密码仍可使用':'绑定后，本人从企业微信登录即为此账号；不绑定会另开新账号'}</small></p><button type="button" className="sx-btn" disabled={busy||locked} onClick={()=>setPanel('bind')}>{same.length?'选择其他人':'选择成员'}</button></div></section>}
      <Access user={user} draft={draft} onDraft={setDraft} modules={modules} settings={settings} ready={modulesReady} duties={duties} duty={duty} onDuty={setDuty} busy={busy}/>
      <section className="pe-lines" aria-label="账号"><h4>账号</h4>
        <div><p>系统管理员<small>{own?'无法更改自己的管理员身份':me.is_owner?'可管理账号、权限、AI 配置、功能开关和日志':'你的账号无法更改此项'}</small></p><Toggle label="系统管理员" on={draft.is_system_admin} disabled={busy||own||!me.is_owner} onChange={()=>setDraft(current=>({...current,is_system_admin:!current.is_system_admin}))}/></div>
        <div><p>登录方式<small>{how}</small></p></div>
        {me.is_owner&&!own&&user.is_active&&(!directory.configured||user.is_system_admin||user.is_ai)&&<div><p>重置密码<small>核实本人身份后提供临时密码</small></p><button type="button" className="sx-btn" disabled={busy} onClick={()=>setPanel('reset')}>重置</button></div>}
        {user.is_active?<div><p>停用账号<small>{own?'无法停用自己的账号':stuck?'无法停用此管理员账号':locked?'立即退出登录，停用后你的账号无法将其重新启用':'立即退出登录，资料和权限保留'}</small></p><button type="button" className="sx-btn" disabled={busy||own||stuck} onClick={()=>setPanel('stop')}>停用</button></div>
          :<div><p>启用账号<small>{stuck?'无法启用此管理员账号':user.left_directory?'该成员已不在通讯录中，下次同步时会再次停用':'恢复原有权限'}</small></p><button type="button" className="sx-btn" disabled={busy||own||stuck} onClick={()=>void setActive(true)}>启用</button></div>}</section>
    </div>
    {dirty&&<footer><span role="status">{phone?'':`${count} 项未保存`}</span><button type="button" className="sx-btn" disabled={busy} onClick={discard}>取消</button><button type="button" className="sx-btn is-main" disabled={busy} onClick={()=>setPanel('confirm')}>{phone?`保存 ${count} 项`:'保存'}</button></footer>}
    {panel==='confirm'&&<Confirm user={user} about={path||'未分配部门'} changes={changes} kept={kept} selfBound={!!users.find(item=>item.id===me.id)?.wecom_userid} busy={busy} phone={phone} onClose={close} onSave={save}/>}
    {panel==='name'&&<Rename user={user} nameOnly={managed&&!user.is_ai} admin={admin} busy={busy} onClose={close} onSave={(name,department)=>run(async()=>{named(await updateUserProfile(user.id,managed&&!user.is_ai?{display_name:name}:{display_name:name,membership:{primary_department_id:department,additional_department_ids:[]}}));close();say('资料已更新');},'未能保存，请重试')}/>}
    {panel==='bind'&&<PickPerson title="选择通讯录成员" note={free.length?'仅显示未绑定账号的成员。':directory.last_success_at?'通讯录成员均已绑定账号。':'请先同步通讯录。'} busy={busy} people={free.map(item=>({id:item.userid,name:item.name,note:[item.job_title,shortPath(item.department)||'未分配部门'].filter(Boolean).join(' · '),words:item.userid}))} onClose={close} onPick={id=>void bind(free.find(item=>item.userid===id)!)}/>}
    {panel==='copy'&&<PickPerson title="选择参照的人" note="仅参照可用功能，管理范围和各项级别不变。" busy={busy} onClose={close} onPick={id=>copyFrom(users.find(item=>item.id===id)!)}
      people={users.filter(item=>item.is_active&&!item.is_system_admin&&item.id!==user.id).sort((a,b)=>Number(b.primary_department_id===user.primary_department_id)-Number(a.primary_department_id===user.primary_department_id)).map(item=>({id:item.id,name:item.display_name,avatar_id:item.avatar_id,note:[directory.members.find(row=>row.userid===item.wecom_userid)?.job_title,shortPath(departmentPath(departments,item.primary_department_id))].filter(Boolean).join(' · '),words:item.username}))}/>}
    {panel==='stop'&&<Sure title={`停用${user.display_name}的账号？`} yes="停用" busy={busy} note={`${path?`${path}。`:''}将立即退出登录，正在运行的 AI 也会停止。资料和权限保留，${locked?'停用后你的账号无法将其重新启用':'之后可重新启用'}。`} onClose={close} onYes={()=>void setActive(false)}/>}
    {panel==='reset'&&<Sure title={`重置${user.display_name}的密码？`} yes={busy?'正在生成':'生成临时密码'} busy={busy} note="原密码立即失效，已登录的设备都会退出。" onClose={close} onYes={()=>void run(async()=>{setTemporary((await issueTemporaryPassword(user.id)).temporary_password);close();},'未能重置，请重试')}/>}
    {temporary&&<Dialog title="临时密码" onClose={()=>setTemporary('')} acts={<><button type="button" className="sx-btn" onClick={()=>setTemporary('')}>关闭</button><button type="button" className="sx-btn is-main" onClick={()=>void copyText(temporary).then(()=>say('已复制')).catch(()=>sayBad('未能复制，请选中密码手动复制'))}>复制</button></>}><output className="pe-secret">{temporary}</output><p className="pe-note">仅显示一次，关闭后无法再查看。24 小时内有效，对方登录后需设置新密码。</p></Dialog>}
  </div>;
}

/** 保存前看一眼改了什么，要不要通知本人。 */
function Confirm({user,about,changes,kept,selfBound,busy,phone,onClose,onSave}:{user:ManagedUser;about:string;changes:ReturnType<typeof accessChanges>['changes'];kept:string[];selfBound:boolean;busy:boolean;phone:boolean;onClose:()=>void;onSave:(notice:AccessNoticeText|null)=>Promise<boolean>}) {
  const bound=!!user.wecom_userid,[tell,setTell]=useState(false),[notice,setNotice]=useState(()=>noticeFor(changes)),[ask,setAsk]=useState(''),[thinking,setThinking]=useState(false),[testing,setTesting]=useState(false),stopper=useRef<AbortController|null>(null);
  useEffect(()=>()=>stopper.current?.abort(),[]);
  const blank=!notice.title.trim()||!notice.text.trim(),sending=tell&&bound;
  const revise=async()=>{
    if(thinking||blank)return;
    const stop=new AbortController();stopper.current=stop;setThinking(true);
    try{setNotice(await reviseAccessNotice(notice,ask.trim(),stop.signal));setAsk('');}catch(reason){if(!stop.signal.aborted)sayBad(reasonOf(reason,'未能改写，请重试'));}finally{setThinking(false);}
  };
  const test=async()=>{
    if(!selfBound){sayBad('你的账号未绑定企业微信，无法预览');return;}
    setTesting(true);
    try{await testAccessNotice({title:notice.title.trim(),text:notice.text.trim()});say('已发送给你，请在企业微信中查看');}catch(reason){sayBad(reasonOf(reason,'未能发送，请重试'));}finally{setTesting(false);}
  };
  const preview=sending&&<button type="button" className="pe-try" disabled={testing||thinking||blank} onClick={()=>void test()}>{testing?'正在发送':'先发给我预览'}</button>;
  return <Dialog width={520} busy={busy} onClose={onClose} title={user.display_name} note={`${about} · 修改 ${Math.max(1,changes.length)} 项`} lead={<UserAvatar user={user} className="sx-face"/>} className="pe-confirm"
    acts={<>{!phone&&preview}<button type="button" className="sx-btn" disabled={busy} onClick={onClose}>取消</button><button type="button" className="sx-btn is-main" disabled={busy||thinking||sending&&blank} onClick={()=>void onSave(sending?{title:notice.title.trim(),text:notice.text.trim()}:null)}>{busy?'正在保存':sending?'确定并通知':'确定'}</button></>}>
    <div className="pe-changes">{changes.length?changes.map(item=><div key={item.id}><p>{item.name}{item.note&&<small>{item.note}</small>}</p><em>{item.kind}</em></div>):<div><p>权限设置<small>相关功能尚未开启，开启后生效</small></p></div>}{kept.length>0&&<p className="pe-note">未变更：{kept.join('、')}</p>}</div>
    <div className="pe-tell"><div><p>发送企业微信通知<small>{bound?'确定后立即生效，对方正在使用时需重新登录':'对方未绑定企业微信，无法发送'}</small></p><Toggle label="发送企业微信通知" on={sending} disabled={!bound||busy} onChange={()=>{stopper.current?.abort();setTell(!tell);}}/></div>
      {sending&&<><div className="pe-letter" data-thinking={thinking||undefined}><input aria-label="通知标题" maxLength={128} readOnly={thinking} value={notice.title} onChange={event=>setNotice({...notice,title:event.target.value})}/><textarea aria-label="通知内容" rows={4} maxLength={512} readOnly={thinking} value={notice.text} onChange={event=>setNotice({...notice,text:event.target.value})}/></div>
        <div className="pe-ask"><input aria-label="修改要求" placeholder={thinking?'AI 正在改写':'输入修改要求；留空则按标题改写'} maxLength={500} readOnly={thinking} value={ask} enterKeyHint="send" onChange={event=>setAsk(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();void revise();}}}/><button type="button" className="sx-btn" disabled={!thinking&&blank} onClick={()=>thinking?stopper.current?.abort():void revise()}>{thinking?'停止':'AI 改写'}</button></div>{phone&&preview}</>}</div>
  </Dialog>;
}

function Rename({user,nameOnly,admin,busy,onClose,onSave}:{user:ManagedUser;nameOnly:boolean;admin:Admin;busy:boolean;onClose:()=>void;onSave:(name:string,department:string|null)=>Promise<boolean>}) {
  const [name,setName]=useState(user.display_name),[department,setDepartment]=useState(user.primary_department_id??null),same=name.trim()===user.display_name&&department===(user.primary_department_id??null),save=()=>{if(name.trim()&&!same)void onSave(name.trim(),department);};
  return <Dialog title={nameOnly?'编辑姓名':'编辑姓名和部门'} width={360} busy={busy} onClose={onClose} acts={<><button type="button" className="sx-btn" disabled={busy} onClick={onClose}>取消</button><button type="button" className="sx-btn is-main" disabled={busy||!name.trim()||same} onClick={save}>{busy?'正在保存':'保存'}</button></>}>
    <form className="pe-form" onSubmit={event=>{event.preventDefault();save();}}><label><span>姓名</span><input className="text-input" maxLength={100} disabled={busy} value={name} onChange={event=>setName(event.target.value)}/></label>
      {!nameOnly&&<div><span>部门</span><PillMenu label="部门" align="r" text={departmentPath(admin.departments,department)||'未分配部门'} value={department??''} disabled={busy} options={[{value:'',label:'未分配部门'},...admin.departments.map(item=>({value:item.id,label:departmentPath(admin.departments,item.id)}))]} onSelect={value=>setDepartment(value||null)}/></div>}
      <p>{nameOnly?'绑定企业微信后，姓名和部门以通讯录为准。':'仅修改姓名和部门，账号、权限和记录不变。'}</p></form></Dialog>;
}

const MOST=30;
function PickPerson({title,note,people,busy,onPick,onClose}:{title:string;note:string;people:{id:string;name:string;avatar_id?:number|null;note:string;words:string}[];busy:boolean;onPick:(id:string)=>void;onClose:()=>void}) {
  const [query,setQuery]=useState(''),word=query.trim().toLocaleLowerCase(),found=people.filter(item=>`${item.name} ${item.note} ${item.words}`.toLocaleLowerCase().includes(word));
  return <Dialog title={title} note={note} width={360} busy={busy} onClose={onClose} acts={<button type="button" className="sx-btn" disabled={busy} onClick={onClose}>取消</button>}>
    {people.length>6&&<Find label="搜索姓名或部门" value={query} onChange={setQuery}/>}
    {found.length?<div className="pe-picks">{found.slice(0,MOST).map(item=><button key={item.id} type="button" disabled={busy} onClick={()=>onPick(item.id)}><UserAvatar user={{id:item.id,display_name:item.name,avatar_id:item.avatar_id}} className="sx-face"/><span>{item.name}<small>{item.note}</small></span></button>)}{found.length>MOST&&<p className="pe-note">另有 {found.length-MOST} 人，可输入姓名缩小范围</p>}</div>:people.length>0&&<p className="pe-note">未找到该成员</p>}</Dialog>;
}

/** 通讯录里还没开通账号的人。 */
export function Member({member,admin,shortPath,phone,onOpened}:{member:DirectoryMember;admin:Admin;shortPath:(path:string)=>string;phone:boolean;onOpened:(id:string)=>void}) {
  const {busy,setBusy,replace}=useStack(),[error,setError]=useState('');
  const open=async()=>{
    setBusy(true);setError('');
    try{const user=await openWecomAccount(member.userid);admin.put(user);onOpened(user.id);if(phone)replace({id:'person',title:user.display_name,arg:user.id});say('账号已开通，可设置权限');await admin.refresh().catch(()=>sayBad(STALE));}
    catch(reason){setError(reasonOf(reason,'未能开通，请重试'));}finally{setBusy(false);}
  };
  const about=[member.job_title,shortPath(member.department)||'未分配部门'].filter(Boolean).join(' · ');
  return <div className="pe-detail"><header>{phone?<small>{about}</small>:<div><h3>{member.name}<i className="pe-tag">企业微信</i></h3><small>{about}</small></div>}</header>{error&&<Warn>{error}</Warn>}
    <None icon={User} title="尚未开通账号" note="首次从企业微信登录时自动开通，也可立即开通并预先设置权限"><button type="button" className="sx-btn is-main" disabled={busy} onClick={()=>void open()}>{busy?'正在开通':'立即开通'}</button></None></div>;
}
