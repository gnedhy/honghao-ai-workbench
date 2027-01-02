import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createAIConfigReader,type ServiceConnection} from '../api';
import {useUnloadGuard} from '../components/Interaction';
import {useSheetMode} from '../components/sheet';
import {UserAvatar} from '../components/UserAvatar';
import {Window} from '../components/Window';
import {ArchiveBox,ChevronLeft,ChevronRight,ClockBack,Info,Settings,Sliders,ToggleSwitch,User,X,type LucideIcon} from '../icons';
import type {CurrentUser,ModuleStatus,WorkbenchStatus} from '../types';
import {About} from './About';
import {departmentPath} from './access';
import {AIConfig} from './AIConfig';
import {ArchivedChats,type ConversationManagementProps} from './Archive';
import {Audit} from './Audit';
import {useAdmin} from './admin';
import {Features} from './Features';
import {Fail,HeadContext,Wait} from './frame';
import {General,type UiFontSize} from './General';
import {MyAccount,type AccountActions} from './MyAccount';
import {People} from './People';
import {lessMotion} from '../motion';
import {useStackHost} from './stack';
import {StackContext} from './ui';

export type {UiFontSize};
type Page='general'|'conversations'|'features'|'ai-config'|'accounts'|'audit'|'about'|'account';
export type SettingsProps=AccountActions&{
  currentUser:CurrentUser;onUserChanged:(user:CurrentUser)=>void;serviceConnection:ServiceConnection;
  moduleStatuses:ModuleStatus[];moduleRegistryState:'loading'|'ready'|'error';workbenchStatuses:WorkbenchStatus[];workbenchRegistryState:'loading'|'ready'|'error';
  uiFontSize:UiFontSize;onUiFontSizeChange:(size:UiFontSize)=>void;onClose:()=>void;initialTab?:'general'|'conversations'|'account'|'about';/** 更新日志先看哪一天 */aboutDay?:string;
  conversationManagement?:Omit<ConversationManagementProps,'ownerId'>;
};

/** 设置：左边分类、右边内容；手机先看分类，点进去能返回。 */
export default function SettingsWindow({currentUser:me,onUserChanged,serviceConnection,moduleStatuses,moduleRegistryState,workbenchStatuses,workbenchRegistryState,uiFontSize,onUiFontSizeChange,onClose,initialTab='general',aboutDay,conversationManagement,...account}:SettingsProps) {
  const phone=useSheetMode(),isAdmin=me.is_system_admin,admin=useAdmin(me,onUserChanged);
  const reader=useMemo(createAIConfigReader,[me.id,isAdmin]);useEffect(()=>()=>reader.clear(),[reader]);
  const [page,setPage]=useState<Page|null>(phone&&initialTab==='general'?null:initialTab),shown=page??(phone?null:'general');
  const {stack,subs,setSubs,ready,confirmation}=useStackHost(),{busy}=stack;
  const busyRef=useRef(false);busyRef.current=busy;useUnloadGuard(false,busyRef);
  const [extra,setExtra]=useState<HTMLElement|null>(null),[tools,setTools]=useState<HTMLElement|null>(null),head=useMemo(()=>({extra,tools}),[extra,tools]);
  // 换页时从右边滑进来一点；返回时回到原来看的位置
  const main=useRef<HTMLDivElement>(null),places=useRef(new Map<string,number>()),depth=subs.length,spot=`${shown}/${subs.map(sub=>`${sub.id}:${sub.arg??''}`).join('/')}`;
  useLayoutEffect(()=>{const element=main.current,kept=places.current;if(!element)return;element.scrollTop=kept.get(spot)??0;return()=>{for(const key of [...kept.keys()])if(key.startsWith(`${spot}/`))kept.delete(key);};},[spot]);
  const last=useRef(depth),moved=useRef('');
  useLayoutEffect(()=>{
    if(moved.current===spot)return;
    moved.current=spot;
    const forward=depth>last.current||phone&&depth===0;last.current=depth;
    if(forward&&!lessMotion())main.current?.animate([{opacity:0,transform:'translateX(10px)'},{opacity:1,transform:'none'}],{duration:220,easing:'cubic-bezier(.22,1,.36,1)'});
  },[spot,depth,phone]);
  // 从通知直接打开时，焦点落在内容上，不停在第一个分类
  const direct=useRef(initialTab==='about');
  useLayoutEffect(()=>{if(direct.current)main.current?.closest<HTMLElement>('.sx-main')?.focus({preventScroll:true});},[]);
  const go=(next:Page)=>stack.leave(()=>{if(next!==page||subs.length){places.current.clear();setSubs([]);setPage(next);}});
  const back=subs.length||phone&&shown?()=>{if(subs.length)stack.pop();else stack.leave(()=>setPage(null));}:undefined;
  type Item={id:Page;name:string;icon:LucideIcon};
  const groups:{name:string;items:Item[]}[]=[
    {name:'通用',items:[{id:'general',name:'常规',icon:Settings},...(conversationManagement?[{id:'conversations' as const,name:'归档的聊天',icon:ArchiveBox}]:[])]},
    ...(isAdmin?[{name:'管理',items:[{id:'accounts' as const,name:'用户和权限',icon:User},{id:'ai-config' as const,name:'AI 配置',icon:Sliders},{id:'features' as const,name:'功能开关',icon:ToggleSwitch},{id:'audit' as const,name:'审计日志',icon:ClockBack}]}]:[]),
    {name:'关于',items:[{id:'about',name:'关于搭子',icon:Info}]},
  ];
  const title=subs.at(-1)?.title??(shown==='account'?'我的账号':groups.flatMap(group=>group.items).find(item=>item.id===shown)?.name??'设置');
  const notice=!me.ai_enabled?'未开通聊天，开通后可设置':moduleRegistryState==='error'?'聊天功能的状态无法读取，请刷新页面':moduleStatuses.some(item=>item.id==='chat'&&item.mode!=='off')?'':'聊天功能已关闭，开启后可设置';
  const restore=useCallback(()=>[...document.querySelectorAll<HTMLElement>('.profile-trigger, .mobile-nav-trigger')].find(item=>!item.closest('[inert]')&&item.getClientRects().length>0)??null,[]);
  const preload=()=>{void reader.read().catch(()=>{});};
  const big=!phone&&subs.at(-1)?.id==='log';
  const settings=admin.settings,managing=(content:()=>React.ReactNode)=>admin.state==='ready'?content():admin.state==='error'?<div className="sx-card sx-fill"><Fail title="管理数据无法读取" onAction={admin.again}/></div>:<div className="sx-card sx-fill"><Wait/></div>;
  const modulesReady=moduleRegistryState==='ready'&&workbenchRegistryState==='ready';
  const mine=<button type="button" className="sx-me" aria-current={shown==='account'?'page':undefined} disabled={busy} onClick={()=>go('account')}><UserAvatar user={me} className="sx-face"/><span><b>{me.display_name}</b><small>我的账号</small></span><ChevronRight size={16} aria-hidden="true"/></button>;
  return <StackContext.Provider value={stack}><HeadContext.Provider value={head}><Window plain title={title} label="设置" className="window--wide window--settings" busy={busy} guard={ready} restore={restore} onClose={onClose} onBack={back}>{(close,drag)=><div className="sx" data-big={big||undefined}>
    {(phone?!shown:!big)&&<nav className="sx-nav" aria-label="设置分类">
      <h2 {...drag}>设置{phone&&<button type="button" className="pane-tool" aria-label="关闭" disabled={busy} onClick={close}><X size={20}/></button>}</h2>
      {phone&&mine}
      <div className="sx-groups">{groups.map(group=><div className="sx-group" key={group.name} role="group" aria-label={group.name}><small aria-hidden="true">{group.name}</small>
        <div>{group.items.map(({id,name,icon:Icon})=><button key={id} type="button" aria-current={shown===id?'page':undefined} disabled={busy} onPointerEnter={id==='ai-config'?preload:undefined} onFocus={id==='ai-config'?preload:undefined} onClick={()=>go(id)}><Icon size={20} aria-hidden="true"/><span>{name}</span>{phone&&<ChevronRight size={16} aria-hidden="true"/>}</button>)}</div></div>)}</div>
      {!phone&&mine}
    </nav>}
    {shown&&<section className="sx-main" tabIndex={-1} aria-label={title}>
      <header {...drag}>{back&&!big&&<button type="button" className="pane-tool sx-back" data-step-back aria-label="返回" disabled={busy} onClick={back}><ChevronLeft size={phone?24:20}/></button>}
        <h2><span>{title}</span><span className="sx-extra" ref={setExtra}/></h2><span className="sx-tools" ref={setTools}/>
        {!phone&&<button type="button" className="pane-tool" aria-label="关闭" autoFocus disabled={busy} onClick={close}><X size={20}/></button>}</header>
      <div className="sx-body" ref={main} onScroll={event=>places.current.set(spot,event.currentTarget.scrollTop)}>
        {shown==='general'&&<General key={me.id} me={me} onUserChanged={onUserChanged} ownerId={me.id} fontSize={uiFontSize} onFontSize={onUiFontSizeChange} loading={moduleRegistryState==='loading'&&!!me.ai_enabled} notice={notice}/>}
        {shown==='conversations'&&(conversationManagement?<ArchivedChats {...conversationManagement} ownerId={me.id}/>:<div className="sx-card sx-fill"><Fail title="聊天暂时无法使用" note=""/></div>)}
        {isAdmin&&shown==='features'&&managing(()=>settings&&<Features settings={settings} onChange={change=>admin.setSettings(current=>current&&change(current))}/>)}
        {isAdmin&&shown==='ai-config'&&<AIConfig reader={reader} users={admin.users.map(user=>user.department?user:{...user,department:departmentPath(admin.departments,user.primary_department_id)})}/>}
        {isAdmin&&shown==='accounts'&&managing(()=><People admin={admin} me={me} modules={moduleStatuses} modulesReady={modulesReady} workbenchStatuses={workbenchStatuses}/>)}
        {isAdmin&&shown==='audit'&&<Audit/>}
        {shown==='about'&&<About ownerId={me.id} connection={serviceConnection} chat={!!me.ai_enabled} admin={isAdmin} at={aboutDay}/>}
        {shown==='account'&&<MyAccount {...account} onUserChanged={onUserChanged}/>}
      </div></section>}
  </div>}</Window></HeadContext.Provider>{confirmation}</StackContext.Provider>;
}
