import {NewsDot} from './NewsBadge';
import {BrandMark} from "./BrandMark";
import { UserAvatar } from "./UserAvatar";
import {NavIcon} from './NavIcon';
import type {NavItem} from './PhoneNav';
import './sidebar.css';
import {Archive,ChevronDown,FolderKanban,FolderPlain,GitBranch,Talk,MoreHorizontal,Palette,PanelLeft,Pencil,Pin,Plus,Search,X} from "../icons";
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent } from "react";
import {WorkbenchOptionMenu} from './WorkbenchMenus';
import {onDemand} from './onDemand';
import {DiscardChangesDialog,useFadingScrollbars} from './Interaction';
import {removeProject} from '../chat/removeProject';
import {projectChoices,RenameChat} from '../chat/chatMenu';
import {lessMotion} from '../motion';
import {foldRow} from './foldRow';
import {useSidebarRows} from './sidebarRows';
import {toast} from './Toaster';
import {useSheetMode, useSwipeClose} from './sheet';
import type {ConversationUpdate} from '../types';
import {ProjectMark,projectLook} from './ProjectMark';
import {useRailMemory} from './railMemory';
import type {FlyGroup} from './SidebarFly';
import {useSafeZone} from './safeZone';
import { type Conversation, type CurrentUser, type ModuleVisibility, type Project, type RuntimeEnvironment } from "../types";

type SidebarProps = {
  currentUser: CurrentUser;
  /** 主导航，和手机底部导航同一份；手机上侧栏只留「插件」。 */
  items: NavItem[];
  /** 正在看的会话；不在聊天页时为空。 */
  selectedConversationId: string | null;
  selectedInProject: boolean;
  currentProjectId: string | null;
  projects: Project[];
  conversations: Conversation[];
  dataState: "loading" | "ready" | "error";
  enabledModules: ModuleVisibility;
  /** 团队工作里的项目；没开团队工作时为空 */ teamProjects:{id:string;title:string;icon?:Project['icon'];color?:Project['color']}[];
  /** 团队项目读到了没有 */ teamReady:boolean;
  onTeamProjectOpen:(id:string)=>void;
  /** 能不能建团队项目 */ teamCreate:boolean;
  /** 收起后停在导航图标上看到的内容 */ flies:Partial<Record<NavItem['id'],FlyGroup[]>>;
  environment: RuntimeEnvironment | null;
  onConversationOpen: (conversationId: string, fromProject: boolean) => void;
  onConversationUpdate:(row:Conversation,changes:ConversationUpdate)=>Promise<boolean>;
  onConversationDelete:(row:Conversation)=>Promise<boolean>;
  /** 换图标、换颜色、移除 */ onProjectChange:(project:Project,changes:Pick<Project,'icon'|'color'|'removed'>)=>Promise<Project>;
  onProjectCreate: (mine:boolean,at:Element,/** 建好就把这段聊天归进去 */chat?:string) => void;
  onProjectOpen: (id:string) => void;
  /** 在团队项目里新建聊天 */ onTeamChat:(id:string)=>void;
  onTeamLook:(id:string,look:Pick<Project,'icon'|'color'>)=>Promise<void>;
  /** 「归到项目」能选的，含团队项目 */ picks:Project[];
  onProjectNewConversation: (id:string|null) => void;
  onDataRetry:()=>void;
  /** peek：悬停时先看，移开就收 */ onSearchOpen: (peek:boolean) => void;
  /** 只收起悬停出来的搜索，点开的不动 */ onSearchLeave: () => void;
  searchPeek: boolean;
  searchOpen: boolean;
  onFeedbackOpen: () => void;
  /** 有新回复没看的聊天，编号用空格隔开 */ unreadChats:string;
  feedbackUnread: number | null;
  profileOpen: boolean;
  onProfileChange: (open:boolean) => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
  onOpenSettings: () => void;
  onOpenArchived: () => void;
  onOpenProfile: () => void;
};

// 面板单独下载，不占首屏
const AccountPanel=onDemand(()=>import('./AccountPanel').then(module=>module.AccountPanel));
const SidebarFly=onDemand(()=>import('./SidebarFly').then(module=>module.default));
const FOLD_KEY='honghao-sidebar-folded';
const readFold=()=>{try{return localStorage.getItem(FOLD_KEY)==='1';}catch{return false;}};

const ProjectLook=lazy(()=>import('./ProjectLook'));

export function Sidebar({
  currentUser, items, selectedConversationId, selectedInProject, currentProjectId, projects:allProjects, picks, conversations, dataState,
  enabledModules, teamProjects, teamReady, onTeamProjectOpen, teamCreate, flies, environment, onConversationOpen, onConversationUpdate, onConversationDelete, onProjectChange, onProjectCreate, onProjectOpen,
  onProjectNewConversation, onTeamChat, onTeamLook, onDataRetry, onSearchOpen, onSearchLeave, searchPeek, searchOpen, onFeedbackOpen, feedbackUnread, unreadChats, profileOpen, onProfileChange, mobileOpen, onMobileClose,
  onOpenSettings, onOpenArchived, onOpenProfile,
}: SidebarProps) {
  const [collapsedProjects, setCollapsedProjects] = useState<string[]>([]);
  const [fullProjects, setFullProjects] = useState<string[]>([]);
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [recentOpen, setRecentOpen] = useState(true);
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [teamOpen, setTeamOpen] = useState(true);
  // 电脑上侧栏可以收成一列图标；记在这台设备上
  const [folded,setFolded]=useState(readFold);
  const fold=(next:boolean)=>{setFolded(next);setFly(null);onProfileChange(false);try{localStorage.setItem(FOLD_KEY,next?'1':'0');}catch{/* 存不下时只在这次打开期间有效 */}};
  // 悬停：停 0.15 秒出现，换到旁边几乎不等；按钮和浮层之间是安全区，在里面不收，路过别的图标不换
  const navigation=useRef<HTMLElement>(null);
  const [fly,setFly]=useState<{id:string;top:number;keyed:boolean}|null>(null);
  const hover=useRef<number|undefined>(undefined),muted=useRef('');
  useEffect(()=>()=>clearTimeout(hover.current),[]);
  const hold=()=>clearTimeout(hover.current);
  const searchButton=()=>[...navigation.current?.querySelectorAll('[data-search]')??[]].find(node=>node.getClientRects().length&&getComputedStyle(node).visibility!=='hidden');
  const aiming=useSafeZone(searchPeek?{key:'search',trigger:searchButton,panel:()=>document.querySelector('.search-panel'),wait:360,others:folded?'.sidebar button':undefined,close:onSearchLeave}
    :fly?{key:fly.id,trigger:()=>navigation.current?.querySelector(`[data-fly="${CSS.escape(fly.id)}"]`),panel:()=>document.querySelector('.sidebar-fly'),wait:240,others:'.sidebar button',close:()=>setFly(null)}:null);
  // 搜索刚收起时鼠标还停在按钮上，别马上又弹出来；移开过一次才算
  const searched=useRef(searchOpen);
  const shut=useRef(0);
  useEffect(()=>{if(searched.current&&!searchOpen){shut.current=performance.now();if(document.querySelector('[data-search]:hover'))muted.current='search';}searched.current=searchOpen;},[searchOpen]);
  const showFly=(node:HTMLElement,keyed=false)=>{setFly({id:node.dataset.fly!,top:node.getBoundingClientRect().top,keyed});};
  // 正朝着开着的浮层走就先不换，停下来再换
  const later=(node:Element,wait:number,show:()=>void)=>{hold();hover.current=window.setTimeout(()=>{if(!node.matches(':hover'))return;if(aiming())later(node,50,show);else show();},wait);};
  const over=(event:React.PointerEvent)=>{
    if(event.pointerType==='touch'||phone)return;
    const node=(event.target as Element).closest<HTMLElement>('[data-fly]'),search=(event.target as Element).closest('[data-search]');
    if(!search&&!node)muted.current='';
    // 搜索收起时盖着的一层撤掉，没动的鼠标也会被当成刚移上来
    if(search&&performance.now()-shut.current<600)muted.current='search';
    if(search){if(muted.current!=='search'&&!searchOpen)later(search,fly?40:150,()=>{setFly(null);onSearchOpen(true);});return;}
    if(node&&folded){if(node.dataset.fly===fly?.id)hold();else if(muted.current!==node.dataset.fly)later(node,fly||searchPeek?40:150,()=>{onSearchLeave();showFly(node);});return;}
    hold();
  };
  const [busy,setBusy]=useState<string|null>(null);
  const profileTrigger=useRef<HTMLButtonElement>(null);
  useFadingScrollbars(navigation);
  const navigationFocus=useRef<HTMLElement|null>(null),opened=useRef(false);
  useEffect(()=>{
    const node=navigation.current;if(!node)return;
    let later=0,resting=0;
    const media=window.matchMedia('(max-width: 767px)'),list=node.querySelector<HTMLElement>('.sidebar__scroll')!;
    // 手机上收起后，整列聊天不再参与计算；高度留着，再打开还在原来的位置。等滑完再换，滑的时候不停顿
    const rest=(away:boolean,now=false)=>{
      clearTimeout(resting);
      if(!away){list.style.contentVisibility=list.style.containIntrinsicHeight='';node.inert=false;return;}
      if(node.inert)return;
      const settle=()=>{list.style.containIntrinsicHeight=list.offsetHeight+'px';list.style.contentVisibility='hidden';node.inert=true;};
      if(now)settle();else resting=window.setTimeout(settle,380);
    };
    if(mobileOpen&&media.matches)navigationFocus.current=document.activeElement as HTMLElement;
    // 刚进来、窗口变窄时没有滑出去这一段，马上让开
    const update=(now=false)=>{
      if(!media.matches&&mobileOpen)onMobileClose();
      const focused=node.contains(document.activeElement);
      const away=media.matches&&!mobileOpen;rest(away,now);
      if(away&&focused){
        later=requestAnimationFrame(()=>{
          // 这一帧里别处已经拿到焦点就不抢
          if(document.activeElement&&document.activeElement!==document.body&&!node.contains(document.activeElement))return;
          const target=navigationFocus.current;
          if(target?.isConnected&&!node.contains(target))target.focus();
          else document.querySelector<HTMLElement>('.mobile-nav-trigger')?.focus();
        });
      }
    };
    update(!opened.current);opened.current=mobileOpen;
    if(mobileOpen&&media.matches)node.focus({preventScroll:true});
    const turn=()=>update(true);
    media.addEventListener('change',turn);
    return()=>{cancelAnimationFrame(later);clearTimeout(resting);media.removeEventListener('change',turn);};
  },[mobileOpen,onMobileClose]);
  useSidebarRows(navigation,conversations,allProjects,dataState==='ready');
  // 撤销回来的那一行，出现的同一刻就从原位撑开
  const back=useRef('');
  useLayoutEffect(()=>{const line=back.current?rowAt(back.current):null;if(line){back.current='';void foldRow(line,true);}});
  const update=async(row:Conversation,changes:ConversationUpdate,said:string,undo?:ConversationUpdate,key?:string)=>{
    if(busy)return false;
    setBusy(row.id);
    const line=key?rowAt(key):null;await foldRow(line);
    try{
      if(!await onConversationUpdate(row,changes)){void foldRow(line,true);return false;}
      toast(said,undo?{action:{label:'撤销',onClick:()=>{back.current=key??'';void onConversationUpdate(row,undo).catch(()=>toast('没有撤回来，再试一次',{tone:'error'}));}}}:{});return true;
    }catch{void foldRow(line,true);toast('没有改成，再试一次',{tone:'error'});return false;}
    finally{setBusy(null);}
  };
  // 点了菜单里的哪一项：改名、删除、图标和颜色、移除项目，都挨着那一行打开
  const [panel,setPanel]=useState<{kind:'name'|'delete';row:Conversation;key:string}|{kind:'look'|'remove';project:Project;key:string;team?:boolean}|null>(null);
  const rowAt=(key:string)=>navigation.current?.querySelector<HTMLElement>(`[data-row="${key}"]`)??null;
  const drop=async(work:()=>Promise<unknown>,said:string,failed:string)=>{
    if(!panel)return;
    const row=rowAt(panel.key);setPanel(null);
    await foldRow(row);
    try{await work();toast(said);}
    catch{void foldRow(row,true);toast(failed,{tone:'error'});}
  };

  useEffect(() => {
    if (currentProjectId) setCollapsedProjects(current=>current.filter(id=>id!==currentProjectId));
  }, [currentProjectId]);

  const openConversation = (conversationId: string, fromProject: boolean) => {
    onConversationOpen(conversationId,fromProject);
    // 换页和收侧栏放在一次里画，底部导航不用先出来再收走
    setTimeout(onMobileClose);
  };

  // 聊天里交给 AI 的事不单独列，状态记在那段聊天上
  const unread=new Set(unreadChats.split(' '));
  const handed=conversations.filter(row=>row.origin_conversation_id),handedWaits=new Set(handed.filter(row=>row.needs_input).map(row=>row.origin_conversation_id)),handedRuns=new Set(handed.filter(row=>row.is_running).map(row=>row.origin_conversation_id));
  const recentConversations = conversations.filter(row=>!row.archived&&!row.origin_conversation_id).reverse();
  const pinnedConversations = recentConversations.filter(row=>row.pinned);
  // 已在「项目」下列出的会话不在「最近」重复；项目不可见（已移除或无权限）时仍留在这里。
  const projects=allProjects.filter(row=>!row.team_id),inTeam=new Map(allProjects.filter(row=>row.team_id).map(row=>[row.team_id!,row.id]));
  const listedProjects=new Set([...projects.map(project=>project.id),...teamProjects.flatMap(row=>inTeam.get(row.id)??[])]);
  const filteredRecent = recentConversations.filter(row=>!row.pinned&&!(row.project_id&&listedProjects.has(row.project_id)));

  const phone=useSheetMode();
  const swipe=useSwipeClose(phone&&mobileOpen,onMobileClose);
  // 收起后鼠标一停就要出来，先下载好
  useEffect(()=>{if(folded)void SidebarFly.preload();},[folded]);
  // 手机没有悬停：打开侧栏后，看得见的长标题各滚一遍
  useEffect(()=>{
    if(!phone||!mobileOpen)return;
    const rows=()=>[...navigation.current?.querySelectorAll(TITLE_ROW)??[]];
    const timer=setTimeout(()=>rollTitles(rows().filter(row=>row.getBoundingClientRect().bottom<innerHeight-90),true),500);
    // 收起时页面往往正在换：等下一帧和移焦点一起做，免得连着排版几次
    return()=>{clearTimeout(timer);requestAnimationFrame(()=>settleTitles(rows()));};
  },[phone,mobileOpen]);
  // 手机上长按一行打开它的菜单；手指动了、滚了就不算
  const press=useRef<{timer:number;x:number;y:number}|null>(null),pressed=useRef(false),held=useRef<HTMLElement|null>(null);
  const release=()=>{if(press.current)clearTimeout(press.current.timer);press.current=null;};
  useEffect(()=>release,[]);
  const longPress=phone?{
    onPointerDown:(event:React.PointerEvent)=>{
      pressed.current=false;release();
      const summary=(event.target as Element).closest('.sidebar-conversation, .ai-project-nav-row')?.querySelector<HTMLElement>('summary');
      if(!summary||summary.contains(event.target as Node)||(event.target as Element).closest('[popover]'))return;
      press.current={x:event.clientX,y:event.clientY,timer:window.setTimeout(()=>{pressed.current=true;navigator.vibrate?.(8);},420)};
      held.current=summary;
    },
    onPointerMove:(event:React.PointerEvent)=>{if(press.current&&Math.hypot(event.clientX-press.current.x,event.clientY-press.current.y)>8)release();},
    // 松手时才打开：按着就打开的话，松手会被浏览器当成点了外面，马上又关掉
    onPointerUp:()=>{release();if(pressed.current)setTimeout(()=>held.current?.click());},onPointerCancel:release,onContextMenu:(event:React.MouseEvent)=>event.preventDefault(),
    onClickCapture:(event:React.MouseEvent)=>{if(pressed.current&&!(event.target as Element).closest('summary, [popover]')){pressed.current=false;event.preventDefault();event.stopPropagation();}},
  }:{};
  const conversationRow=(row:Conversation,project=false)=>{
    const active=selectedConversationId===row.id&&selectedInProject===project;
    const locked=row.is_running||row.needs_input;
    const pinLabel=row.pinned?'取消置顶':'置顶',pinIcon=<Pin size={20}/>;
    const branch=BRANCH_SUFFIX.test(row.title);
    const key=(project?'p-':'c-')+row.id;
    return <div className="sidebar-conversation" data-row={key} data-hold={panel?.key===key||undefined} key={row.id}>
    <button className={`${project?'project-thread':'conversation-row'}${active?' is-active':''}`} aria-current={active?'page':undefined} type="button" onClick={()=>openConversation(row.id,project)}>
      <ScrollingTitle>{branch?row.title.replace(BRANCH_SUFFIX,''):row.title||'新聊天'}</ScrollingTitle>{branch&&<GitBranch className="sidebar-branch" size={14} role="img" aria-label="分支"/>}{row.needs_input||handedWaits.has(row.id) ? <span className="sidebar-needs-input">等你回答</span> : (row.is_running||handedRuns.has(row.id)) && <i className="sidebar-running" role="img" aria-label="正在做"/>}{unread.has(row.id)&&!active&&!row.needs_input&&!row.is_running&&<i className="nav-new" role="img" aria-label="有新回复"/>}
    </button>
    {/* 置顶等操作都在「…」菜单里。当前会话常显「…」；电脑上其它行悬停才出现，触屏上其它行不显示 */}
    {row.owner_id===currentUser.id&&<div className="sidebar-conversation-actions"><WorkbenchOptionMenu lazy label={`${row.title}会话操作`} value={row.project_id??'out'} display={<MoreHorizontal size={18}/>} className="ai-project-menu sidebar-conversation-menu"
      disabled={busy!==null} options={[{value:'pin',label:pinLabel,icon:pinIcon},{value:'name',label:'改名',icon:<Pencil size={20}/>},
        {value:'project',label:'归到项目',icon:<FolderPlain size={20}/>,swap:true,children:projectChoices(picks),disabled:locked,title:locked?'AI 做完以后可以移动':undefined},
        {value:'archive',label:'归档',icon:<Archive size={20}/>},{value:'delete',label:'删除',icon:<X size={20}/>,disabled:locked,title:locked?'AI 做完以后可以删除':undefined}]}
      onSelect={value=>{
        if(value==='name'||value==='delete')setPanel({kind:value,row,key});
        else if(value==='pin')void update(row,{pinned:!row.pinned},row.pinned?'已取消置顶':'已置顶');
        else if(value==='archive')void update(row,{archived:true},'已归档，在「归档的聊天」里能找回',{archived:false},key);
        else if(value==='new'){const at=rowAt(key);if(at)onProjectCreate(true,at,row.id);}
        else if(value==='out'){if(row.project_id)void update(row,{project_id:null},'已移出项目',{project_id:row.project_id});}
        else if(value!==row.project_id)void update(row,{project_id:value},`已归到「${picks.find(item=>item.id===value)?.title}」`,{project_id:row.project_id??null});
      }}/>
    </div>}
  </div>;
  };

  /** 一个项目：名字点开收起，右边新建聊天和「…」；团队项目和自己的项目一样 */
  const projectRow=(project:Pick<Project,'id'|'title'|'icon'|'color'|'owner_id'>,team=false)=>{
    const place=team?inTeam.get(project.id):project.id,chats=recentConversations.filter(row=>place&&row.project_id===place);
    // 团队项目里还没有自己的聊天时先收着，点了才展开
    const shut=team&&!chats.length,key=shut?'open:'+project.id:project.id,expanded=shut===collapsedProjects.includes(key),full=fullProjects.includes(project.id),mine=project.owner_id===currentUser.id;
    return <div className="project-entry" key={project.id}>
      <div className="ai-project-nav-row" data-row={project.id} data-hold={panel?.key===project.id||undefined}>
        <button className={expanded?'project-row is-expanded':'project-row'} type="button" aria-expanded={expanded} onClick={()=>setCollapsedProjects(current=>current.includes(key)?current.filter(id=>id!==key):[...current,key])}>
          <ProjectMark {...(team?projectLook(project.id,project):project)}/><ScrollingTitle>{project.title}</ScrollingTitle><ChevronDown className="project-row__chevron" size={18} aria-hidden="true"/>
        </button>
        <div className="ai-project-nav-actions">
          <WorkbenchOptionMenu lazy label={`${project.title}项目操作`} value="" display={<MoreHorizontal size={18}/>} className="ai-project-menu"
            options={[{value:'details',label:'打开项目',icon:<FolderKanban size={20}/>},...(phone&&(team||mine)?[{value:'chat',label:'新建聊天',icon:<Pencil size={20}/>}]:[]),...(team||mine?[{value:'look',label:'图标和颜色',icon:<Palette size={20}/>}]:[]),...(!team&&mine?[{value:'remove',label:'移除项目',icon:<X size={20}/>}]:[])]}
            onSelect={value=>{
              if(value==='look'||value==='remove'){setPanel({kind:value,project:{revision:0,...project,...(team?projectLook(project.id,project):{})},key:project.id,team});return;}
              (value==='chat'?team?onTeamChat:onProjectNewConversation:team?onTeamProjectOpen:onProjectOpen)(project.id);onMobileClose();
            }}/>
          {(team||mine)&&<button type="button" className="sidebar-group__action" aria-label={`在${project.title}里新建聊天`} data-tooltip="新建聊天" onClick={()=>{(team?onTeamChat:onProjectNewConversation)(project.id);onMobileClose();}}><Pencil size={18}/></button>}
        </div>
      </div>
      <div className="ui-collapse" data-open={expanded} inert={!expanded}><div><div className="project-thread-list">
        {chats.length===0&&<p className="sidebar-empty sidebar-empty--nested">暂无聊天</p>}
        {(full?chats:chats.slice(0,5)).map(row=>conversationRow(row,true))}
        {chats.length>5&&<button className="sidebar-show-more" type="button" aria-label={`${full?'收起':'展开显示'}${project.title}会话`} onClick={()=>setFullProjects(current=>full?current.filter(id=>id!==project.id):[...current,project.id])}>{full?'收起显示':'展开显示'}</button>}
      </div></div></div>
    </div>;
  };

  // 收起后留下的项目图标：团队的在前，最多 8 个
  const railTeam=teamProjects.map(row=>({...row,icon:projectLook(row.id,row).icon,fresh:false,mine:false,waiting:false})),mineReady=dataState==='ready'||projects.length>0;
  const kept=useRailMemory(currentUser.id,teamReady?railTeam:null,mineReady?projects:null),waiting=(mine:boolean)=>(row:typeof kept.team[number])=>({id:row.id,icon:row.icon,title:mine?'我的项目':'团队项目',mine,fresh:false,waiting:true});
  const railProjects=enabledModules.chat?[...(teamReady?railTeam:kept.team.map(waiting(false))),...(!mineReady&&dataState==='loading'?kept.mine.map(waiting(true)):projects.map(row=>({id:row.id,title:row.title,icon:row.icon,mine:true,fresh:recentConversations.some(chat=>chat.project_id===row.id&&unread.has(chat.id)),waiting:false})))].slice(0,8):[];
  const flyProject=railProjects.find(row=>row.id===fly?.id&&!row.waiting);
  const flyGroups=fly?flies[fly.id as NavItem['id']]??(flyProject?[{title:flyProject.title,empty:'暂无聊天',rows:recentConversations.filter(row=>row.project_id===(flyProject.mine?flyProject.id:inTeam.get(flyProject.id)??'')).slice(0,8).map(row=>({key:row.id,label:row.title,fresh:unread.has(row.id),running:row.is_running,go:()=>onConversationOpen(row.id,true)}))}]:null):null;

  return (
    <>
      {fly&&flyGroups&&<SidebarFly id={fly.id} top={fly.top} groups={flyGroups} wide={!flyProject} takeFocus={fly.keyed} onClose={back=>{const node=navigation.current?.querySelector<HTMLElement>(`[data-fly="${CSS.escape(fly.id)}"]`);muted.current=fly.id;setFly(null);if(back)node?.focus();}}/>}
      <button className="sidebar-backdrop" type="button" aria-hidden={!mobileOpen} tabIndex={-1} aria-label="关闭导航" onClick={onMobileClose} />
      <aside ref={navigation} tabIndex={-1} aria-label="侧栏" className={"sidebar"+(mobileOpen?" is-mobile-open":"")+(folded?" is-folded":"")} {...swipe} onPointerOver={over} onPointerLeave={()=>{hold();muted.current='';}}>
        <div className="sidebar__brand">
          <div className="brand-button">
            <BrandMark />
            {environment === "test" && <span className="environment-badge">测试</span>}
          </div>
          <div className="sidebar__brand-actions">
            <button className="sidebar-search" type="button" aria-label="搜索" aria-haspopup="dialog" aria-expanded={searchOpen} data-search onClick={()=>{hold();onSearchOpen(false);}}><Search size={20} aria-hidden="true" /><span aria-hidden="true">搜索</span></button>
            <button className="icon-button sidebar__fold" type="button" aria-label="收起侧栏" title="收起侧栏" onClick={()=>fold(true)}><PanelLeft size={20} /></button>
            <button className="icon-button sidebar__close" type="button" aria-label="关闭导航" onClick={onMobileClose}><X size={20} /></button>
          </div>
          <button className="sidebar__unfold" type="button" aria-label="展开侧栏" data-tooltip="展开" tabIndex={folded?0:-1} onClick={()=>fold(false)}><PanelLeft size={20} /></button>
        </div>

        <button className="sidebar-rail-search" type="button" aria-label="搜索" aria-haspopup="dialog" aria-expanded={searchOpen} data-search tabIndex={folded?0:-1} onClick={()=>{hold();onSearchOpen(false);}}><Search size={20} aria-hidden="true"/></button>

        <nav className="primary-nav" aria-label="主要导航">
          {items.map(item=><button key={item.id} type="button" className={'nav-row'+(item.active?' is-active':'')} data-nav={item.id} data-fly={flies[item.id]?item.id:undefined} data-tooltip={folded&&!flies[item.id]?item.label:undefined} aria-label={item.label} aria-current={item.active?'page':undefined} onKeyDown={event=>{if(event.key==='ArrowRight'&&folded&&flies[item.id]){event.preventDefault();showFly(event.currentTarget,true);}}} onClick={()=>{hold();setFly(null);muted.current=item.id;item.go();onMobileClose();}}>
            <NavIcon name={item.id} active={item.active}/><span>{item.label}</span>
          </button>)}
        </nav>

        {railProjects.length>0&&<div className="sidebar-rail">{railProjects.map(row=><button key={row.id} type="button" data-fly={row.id} aria-label={row.title+(row.fresh?'，有新回复':'')} aria-expanded={fly?.id===row.id} onKeyDown={event=>{if(event.key==='ArrowRight'&&!row.waiting){event.preventDefault();showFly(event.currentTarget,true);}}} onClick={()=>{hold();setFly(null);muted.current=row.id;(row.mine?onProjectOpen:onTeamProjectOpen)(row.id);}}><ProjectMark icon={row.icon} line/>{row.fresh&&<i className="nav-new"/>}</button>)}</div>}

        <div className="sidebar__scroll fading-scrollbar" {...longPress} {...titleRoll}>
          {enabledModules.chat && <>
            {pinnedConversations.length>0&&<SidebarGroup title="置顶" expanded={pinnedOpen} onToggle={()=>setPinnedOpen(open=>!open)}>{pinnedConversations.map(row=>conversationRow(row))}</SidebarGroup>}
            {(teamProjects.length>0||teamCreate)&&<SidebarGroup title="团队项目" expanded={teamOpen} onToggle={()=>setTeamOpen(open=>!open)} action={teamCreate&&<div className="sidebar-header-actions"><button className="sidebar-group__action" type="button" aria-label="新建团队项目" onClick={event=>onProjectCreate(false,event.currentTarget)}><Plus size={18} /></button></div>}>{teamProjects.map(row=>projectRow(row,true))}</SidebarGroup>}
            <SidebarGroup title="我的项目" expanded={projectsOpen} onToggle={()=>setProjectsOpen(open=>!open)} action={<div className="sidebar-header-actions"><button className="sidebar-group__action" type="button" aria-label="新建项目" onClick={event=>onProjectCreate(true,event.currentTarget)}><Plus size={18} /></button></div>}>
            {dataState === "loading" && !projects.length && <p className="sidebar-empty">正在读取</p>}
            {dataState === "error" && <p className="sidebar-empty" role="alert">项目没有读出来<button type="button" onClick={onDataRetry}>重试</button></p>}
            {dataState === "ready" && projects.length === 0 && <p className="sidebar-empty">还没有项目</p>}
            {projects.map(row=>projectRow(row))}
            </SidebarGroup>
            <SidebarGroup title="最近" expanded={recentOpen} onToggle={()=>setRecentOpen(open=>!open)} action={<div className="sidebar-header-actions"><WorkbenchOptionMenu label="最近列表操作" value="" display={<MoreHorizontal size={18}/>} className="ai-project-menu sidebar-header-menu" options={[{value:'archived',label:'归档的聊天',icon:<Archive size={20}/>}]} onSelect={onOpenArchived}/><button type="button" className="sidebar-group__action" aria-label="新建聊天" data-tooltip="新建聊天" onClick={()=>{onProjectNewConversation(null);onMobileClose();}}><Pencil size={18}/></button></div>}>
            {dataState === "ready" && filteredRecent.length === 0 && <p className="sidebar-empty">暂无聊天</p>}
            {filteredRecent.map(row=>conversationRow(row))}
            </SidebarGroup>
          </>}
        </div>

        <div className="profile-area" onBlur={event=>{if(profileOpen&&!event.currentTarget.contains(event.relatedTarget))onProfileChange(false);}}>
          {profileOpen && (
            <AccountPanel actor={currentUser.id} tasks={enabledModules.tasks} trigger={profileTrigger} onProfile={onOpenProfile} onSettings={onOpenSettings} onClose={()=>onProfileChange(false)}/>
          )}
          <div className="profile-footer-actions"><button ref={profileTrigger} className="profile-trigger" type="button" aria-haspopup="menu" onPointerEnter={()=>void AccountPanel.preload()} onClick={()=>onProfileChange(!profileOpen)} aria-expanded={profileOpen}>
            <UserAvatar user={currentUser} className="avatar" />
            <span className="profile-trigger__copy"><strong>{currentUser.display_name}</strong><small>{currentUser.department ?? (currentUser.is_system_admin ? "系统管理员" : "企业用户")}</small></span>
          </button><button className="icon-button sidebar-feedback" type="button" data-tooltip="意见反馈" aria-label={`意见反馈${feedbackUnread ? `，${feedbackUnread} 条未读` : ""}`} onClick={onFeedbackOpen}><Talk size={22} /><NewsDot count={feedbackUnread} corner/></button></div>
        </div>
      </aside>
      {panel?.kind==='name'&&<RenameChat title={panel.row.title} anchor={()=>rowAt(panel.key)} onClose={()=>setPanel(null)} onSave={async title=>title===panel.row.title||update(panel.row,{title},'名字改好了')}/>}
      {panel?.kind==='look'&&<Suspense fallback={null}><ProjectLook project={projects.find(row=>row.id===panel.project.id)??panel.project} anchor={()=>rowAt(panel.key)?.querySelector('.project-mark')??null} onPick={panel.team?async(row,look)=>{await onTeamLook(row.id,look);return {...row,...look};}:onProjectChange} onClose={()=>setPanel(null)}/></Suspense>}
      {panel?.kind==='delete'&&<DiscardChangesDialog at={rowAt(panel.key)} title={`删除「${panel.row.title}」？`} description="聊天记录会删掉，不能恢复。AI 做的成果和你上传的文件还在资料库里。" cancelLabel="取消" confirmLabel="删除" onCancel={()=>setPanel(null)} onDiscard={()=>void drop(()=>onConversationDelete(panel.row),'已删除','没有删掉，再试一次')}/>}
      {panel?.kind==='remove'&&<DiscardChangesDialog at={rowAt(panel.key)} title={`移除「${panel.project.title}」？`} description="聊天和文件都会留着，只是不再归到这个项目。" cancelLabel="取消" confirmLabel="移除" onCancel={()=>setPanel(null)} onDiscard={()=>{const row=rowAt(panel.key),gone=panel.project;setPanel(null);void foldRow(row).then(()=>removeProject(gone,onProjectChange)).then(done=>{if(!done)void foldRow(row,true);});}}/>}
    </>
  );
}

// 分支会话标题带「（分支）」后缀，侧栏窄时总被截掉；改在标题右侧放分支图标
const BRANCH_SUFFIX=/（分支）$/;

function SidebarGroup({ title, children, action, expanded=true, onToggle }: { title: string; children: React.ReactNode; action?: React.ReactNode; expanded?:boolean; onToggle?:()=>void }) {
  return (
    <section className="sidebar-group">
      <header><h2>{onToggle?<button className="sidebar-group__toggle" type="button" aria-label={`${expanded?'收起':'展开'}${title}`} aria-expanded={expanded} onClick={onToggle}>{title}<ChevronDown size={14}/></button>:title}</h2>{action}</header>
      <div className="ui-collapse" data-open={expanded} inert={!expanded}><div>{children}</div></div>
    </section>
  );
}

// 名字放不下时：停在行上半秒后慢慢滚到头，停一下再快些滚回来；移开时从当前位置收回
const rolling=new WeakMap<Element,Animation>();
const titleOf=(row:Element|null)=>row?.querySelector<HTMLElement>('.sidebar-scrolling-title__text');
// 一次动好几条时先全部量完再动：边量边动，每条都会让整页重新排版
const rollTitles=(rows:(Element|null)[],once=false)=>{
  if(lessMotion())return;
  const found=rows.map(titleOf).filter(text=>text?.parentElement&&!rolling.has(text)).map(text=>({text:text!,box:text!.parentElement!,far:text!.scrollWidth-text!.parentElement!.clientWidth+14}));
  found.forEach(({text,box,far})=>{if(far>=17)roll(text,box,far,once);});
};
const roll=(text:HTMLElement,box:HTMLElement,far:number,once:boolean)=>{
  const go=far/42*1000,steps=[500,go,1300,520,900],all=steps.reduce((a,b)=>a+b,0),at=[0];
  steps.forEach(step=>at.push(at[at.length-1]+step/all));
  const end=`translateX(${-far}px)`;
  box.dataset.rolling='';
  const run=text.animate([{transform:'none',offset:0},{transform:'none',offset:at[1],easing:'cubic-bezier(.2,0,.8,1)'},{transform:end,offset:at[2]},{transform:end,offset:at[3],easing:'cubic-bezier(.4,0,.2,1)'},{transform:'none',offset:at[4]},{transform:'none',offset:1}],{duration:all,iterations:once?1:Infinity});
  rolling.set(text,run);
  if(once)run.finished.then(()=>settleTitles([text.closest(TITLE_ROW)]),()=>{});
};
const settleTitles=(rows:(Element|null)[])=>{
  const found=rows.map(titleOf).filter(text=>text&&rolling.has(text)).map(text=>({text:text!,x:new DOMMatrix(getComputedStyle(text!).transform).e}));
  found.forEach(({text,x})=>{
    rolling.get(text)!.cancel();rolling.delete(text);delete text.parentElement!.dataset.rolling;
    if(x<-1)text.animate([{transform:`translateX(${x}px)`},{transform:'none'}],{duration:220,easing:'cubic-bezier(.3,.7,.2,1)'});
  });
};
const TITLE_ROW='.sidebar-conversation, .ai-project-nav-row';
const titleRoll={
  onPointerOver:(event:PointerEvent)=>{const row=(event.target as Element).closest(TITLE_ROW);if(event.pointerType==='mouse'&&row&&!row.contains(event.relatedTarget as Node|null))rollTitles([row]);},
  onPointerOut:(event:PointerEvent)=>{const row=(event.target as Element).closest(TITLE_ROW);if(event.pointerType==='mouse'&&row&&!row.contains(event.relatedTarget as Node|null))settleTitles([row]);},
  onFocus:(event:FocusEvent)=>{if(event.target.matches(':focus-visible'))rollTitles([event.target.closest(TITLE_ROW)]);},
  onBlur:(event:FocusEvent)=>{const row=event.target.closest(TITLE_ROW);if(!row?.matches(':hover'))settleTitles([row]);},
};
const ScrollingTitle=({children}:{children:string})=><span className="sidebar-scrolling-title"><span className="sidebar-scrolling-title__text">{children}</span></span>;
