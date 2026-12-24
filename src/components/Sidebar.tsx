import type {TaskReminder} from '../tasks/taskFilters';
import {BrandMark} from "./BrandMark";
import { UserAvatar } from "./UserAvatar";
import {sectionNavigation,workbenchPages,workbenches} from "../workbenchRegistry";
import { LoaderCircle, Archive, Check, GitBranch, Puzzle, FolderClosed, Pencil, Pin, PinOff, ChevronDown, ChevronUp, ListFilter, LogOut, MessageSquareMore, MoreHorizontal, PanelRight, PanelsTopLeft, Plus, Search, Settings, SquarePen, Info, UserRound, X, type LucideIcon,  } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import {WorkbenchOptionMenu,moveMenuFocus} from './WorkbenchMenus';
import {useFadingScrollbars,useUnsavedChanges} from './Interaction';
import {useSheetMode, useSwipeClose} from './sheet';
import type {ConversationUpdate} from '../types';
import {ProjectMark} from './ProjectMark';
import type {LockedModule} from '../moduleAccess';
import { AIRESULTS_PAGE_LABELS, type AiresultsPage, type Conversation, type CurrentUser, type ModuleVisibility, type Project, type RuntimeEnvironment, type Section, type WorkbenchId, type WorkbenchStatus } from "../types";

type SidebarProps = {
  currentUser: CurrentUser;
  activeSection: Section;
  skillsOpen?:boolean;
  onSkillsOpen?:()=>void;
  fileLibraryOpen:boolean;
  onLibraryOpen:()=>void;
  selectedConversationId: string | null;
  selectedInProject: boolean;
  currentProjectId: string | null;
  projects: Project[];
  projectSummaries: Record<string,{conversationCount:number|null;taskCount:number|null;runningCount:number|null}>;
  conversations: Conversation[];
  dataState: "loading" | "ready" | "error";
  enabledModules: ModuleVisibility;
  /** 服务器开着、但这个账号没授权的模块，置灰列在「未授权模块」里。 */
  lockedModules: LockedModule[];
  environment: RuntimeEnvironment | null;
  openedWorkbenchId: WorkbenchId | null;
  airesultsPage: AiresultsPage;
  onAiresultsPageChange: (page: AiresultsPage) => void;
  workbenchStatuses: WorkbenchStatus[];
  /** 切换到另一个工作台；null 回工作台首页。 */
  onWorkbenchSwitch: (id: WorkbenchId | null) => void;
  onSectionChange: (section: Section) => void;
  onNewConversation: () => void;
  onConversationOpen: (conversationId: string, fromProject: boolean) => void;
  onConversationUpdate:(row:Conversation,changes:ConversationUpdate)=>Promise<boolean>;
  onProjectCreate: () => void;
  onProjectOpen: (id:string) => void;
  onProjectNewConversation: (id:string) => void;
  onDataRetry:()=>void;
  onSearchOpen: () => void;
  onFeedbackOpen: () => void;
  feedbackUnread: number | null;
  profileOpen: boolean;
  onProfileChange: (open:boolean) => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
  onOpenSettings: () => void;
  onOpenArchived: () => void;
  taskReminder: TaskReminder;
  onOpenProfile: () => void;
  onLogout: () => Promise<void>;
};

const navItems=sectionNavigation;
const sectionIcon=(id:string)=>sectionNavigation.find(item=>item.id===id)!.icon;
const lockedNav:Record<LockedModule,{label:string;icon:LucideIcon}>={
  chat:{label:'新聊天',icon:sectionIcon('chat')},plugins:{label:'插件',icon:Puzzle},library:{label:'资料库',icon:sectionIcon('knowledge')},
  workbench:{label:'工作台',icon:sectionIcon('workbench')},tasks:{label:'任务面板',icon:sectionIcon('tasks')},
};

export function Sidebar({
  taskReminder,
  currentUser,
  activeSection,
  fileLibraryOpen,skillsOpen,onSkillsOpen,
  onLibraryOpen,
  selectedConversationId,
  selectedInProject,
  currentProjectId,
  projects,
  projectSummaries,
  conversations,
  dataState,
  enabledModules,
  lockedModules,
  environment,
  openedWorkbenchId,
  airesultsPage,
  onAiresultsPageChange,
  workbenchStatuses,
  onWorkbenchSwitch,
  onSectionChange,
  onNewConversation,
  onConversationOpen,
  onConversationUpdate,
  onProjectCreate,
  onProjectOpen,
  onProjectNewConversation,
  onDataRetry,
  onSearchOpen,
  onFeedbackOpen,
  feedbackUnread,
  profileOpen,
  onProfileChange,
  mobileOpen,
  onMobileClose,
  onOpenSettings,
  onOpenArchived,
  onOpenProfile,
  onLogout,
}: SidebarProps) {
  const [collapsedProjects, setCollapsedProjects] = useState<string[]>([]);
  const [fullProjects, setFullProjects] = useState<string[]>([]);
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [recentOpen, setRecentOpen] = useState(true);
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [lockedOpen, setLockedOpen] = useState(false);
  const [recentFilter, setRecentFilter] = useState('all');
  const [renaming,setRenaming]=useState<Conversation|null>(null);
  const [renamingInProject,setRenamingInProject]=useState(false);
  const [name,setName]=useState('');
  const [busy,setBusy]=useState<string|null>(null);
  const [actionError,setActionError]=useState('');
  const profileTrigger=useRef<HTMLButtonElement>(null);
  const navigation=useRef<HTMLElement>(null);
  useFadingScrollbars(navigation);
  const navigationFocus=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    const node=navigation.current;if(!node)return;
    const media=window.matchMedia('(max-width: 767px)');
    if(mobileOpen&&media.matches)navigationFocus.current=document.activeElement as HTMLElement;
    const update=()=>{
      if(!media.matches&&mobileOpen)onMobileClose();
      const focused=node.contains(document.activeElement);
      node.inert=media.matches&&!mobileOpen;
      if(node.inert&&focused){
        const target=navigationFocus.current;
        if(target?.isConnected&&!node.contains(target))target.focus();
        else document.querySelector<HTMLElement>('.mobile-nav-trigger')?.focus();
      }
    };
    update();
    if(mobileOpen&&media.matches)node.querySelector<HTMLElement>('.sidebar__close')?.focus();
    media.addEventListener('change',update);
    return()=>media.removeEventListener('change',update);
  },[mobileOpen,onMobileClose]);
  const renameLeave=useUnsavedChanges(Boolean(renaming&&name.trim()!==renaming.title),busy!==null,'关闭后，本次未保存的会话名称将不会保留。');
  const cancelRename=()=>{setRenaming(null);setActionError('');};
  // 编辑中途名称被别处改了：马上提示，保留正在输入的名称，下次保存按最新版本提交
  useEffect(()=>{
    if(!renaming)return;
    const current=conversations.find(row=>row.id===renaming.id);
    if(!current){setRenaming(null);return;}
    if(current.revision!==renaming.revision){setRenaming(current);setActionError(`当前名称：${current.title}。名称已更新，提议已保留；请核对后再次保存。`);}
  },[conversations,renaming]);
  // 会话名称直接在标题上编辑：名称有改动才出现对勾和叉；对勾保存，叉放弃并恢复原标题
  const submitRename=async()=>{
    if(!renaming||busy!==null||!name.trim()||name.trim()===renaming.title)return;
    const current=conversations.find(row=>row.id===renaming.id)??renaming;
    if(current.revision!==renaming.revision){setRenaming(current);setActionError(`当前名称：${current.title}。名称已更新，提议已保留；请核对后再次保存。`);return;}
    if(await update(renaming,{title:name.trim()}))setRenaming(null);
  };
  const update=async(row:Conversation,changes:ConversationUpdate)=>{
    if(busy)return false;
    setBusy(row.id);setActionError('');
    try{return await onConversationUpdate(row,changes);}
    catch{setActionError('操作结果未确认，已重新读取列表，请核对后重试。');return false;}
    finally{setBusy(null);}
  };

  useEffect(() => {
    if (currentProjectId) setCollapsedProjects(current=>current.filter(id=>id!==currentProjectId));
  }, [currentProjectId]);

  const selectSection = (section: Section) => {
    onSectionChange(section);
    onMobileClose();
  };

  const openConversation = (conversationId: string, fromProject: boolean) => {
    onConversationOpen(conversationId,fromProject);
    onMobileClose();
  };

  const navLink=(label:string,Icon:LucideIcon,active:boolean,select:()=>void,section=false,reminder:TaskReminder=null)=>(
    <button key={label} type="button" className={(section?'workbench-page-row':'nav-row')+(active?' is-active':'')} aria-current={active?'page':undefined} aria-description={reminder?.detail} onClick={select}>
      <Icon size={18} strokeWidth={active ? 2 : 1.75} aria-hidden="true"/><span>{label}</span>{reminder&&<span className="nav-reminder" data-tone={reminder.tone} data-tooltip={reminder.detail} aria-hidden="true">{reminder.count}</span>}
    </button>
  );

  // 进入 AI成果共享 后：「工作台」行右侧是工作台切换，下面挂本工作台的页面；只有当前页面有选中态。提报管理只给评审人和管理员。
  const airesultsOpen=activeSection==='workbench'&&openedWorkbenchId==='airesults'&&!skillsOpen&&!fileLibraryOpen;
  const airesultsNav=(label:string,Icon:LucideIcon)=>{
    const switchable=workbenches.filter(item=>workbenchStatuses.some(status=>status.id===item.id&&status.mode==='active'));
    const pages=workbenchPages.airesults.filter(page=>(page.id!=='manage'&&page.id!=='review')||currentUser.is_system_admin||(currentUser.scope_levels.airesults??0)>=3);
    return <>
      <div className="air-wbrow">
        <button type="button" className="nav-row" aria-current="true" onClick={()=>{onWorkbenchSwitch(null);onMobileClose();}}><Icon size={18} strokeWidth={1.75} aria-hidden="true"/><span>{label}</span></button>
        <WorkbenchOptionMenu side="right" label="切换工作台" value="airesults" className="ai-project-menu air-wbswitch"
          display={<><span className="air-wbswitch__name" title="AI成果共享">AI成果共享</span><span className="air-wbswitch__caret"><ChevronDown size={14} strokeWidth={1.75} aria-hidden="true"/></span></>}
          header={<div className="air-wbswitch__head">切换工作台</div>}
          options={[...[...switchable].sort((a,b)=>Number(b.id==='airesults')-Number(a.id==='airesults')).map(item=>{const ItemIcon=item.icon;return {value:item.id as string,label:item.title,description:item.department,icon:<ItemIcon size={16} strokeWidth={1.75}/>};}),
            {value:'all',label:'全部工作台',icon:<PanelsTopLeft size={16} strokeWidth={1.75}/>}]}
          onSelect={value=>{if(value!=='airesults'){onWorkbenchSwitch(value==='all'?null:value as WorkbenchId);onMobileClose();}}}/>
      </div>
      <div className="air-subnav-a air-subnav-a--tight" role="group" aria-label="AI成果共享">{pages.map(({id,icon:PageIcon})=><button key={id} type="button" className={'workbench-page-row'+(airesultsPage===id?' is-active':'')} aria-current={airesultsPage===id?'page':undefined} onClick={()=>{onAiresultsPageChange(id);onMobileClose();}}><PageIcon size={16} strokeWidth={airesultsPage===id?2:1.75} aria-hidden="true"/><span>{AIRESULTS_PAGE_LABELS[id]}</span></button>)}</div>
    </>;
  };

  const recentConversations = conversations.filter(row=>!row.archived).reverse();
  const pinnedConversations = recentConversations.filter(row=>row.pinned);
  // 已在「项目」下列出的会话不在「最近」重复；项目不可见（已移除或无权限）时仍留在这里。
  const listedProjects=new Set(projects.map(project=>project.id));
  const filteredRecent = recentConversations.filter(row=>!row.pinned&&!(row.project_id&&listedProjects.has(row.project_id))&&(recentFilter==='all'||row.mode===recentFilter));
  const projectOptions=projects.filter(project=>!project.removed&&project.owner_id===currentUser.id).map(project=>({
    value:project.id,label:project.title,title:project.title,icon:<ProjectMark icon={project.icon} color={project.color}/>
  }));
  const filterMenu=<WorkbenchOptionMenu side="right" label="会话筛选" value={recentFilter} display={<ListFilter size={16}/>} className="ai-project-menu sidebar-header-menu" options={[{value:'all',label:'全部'},{value:'chat',label:'聊天'},{value:'work',label:'工作'}]} onSelect={setRecentFilter}/>;

  const phone=useSheetMode();
  const swipe=useSwipeClose(phone&&mobileOpen,onMobileClose);
  const conversationRow=(row:Conversation,project=false)=>{
    const active=!skillsOpen&&!fileLibraryOpen&&activeSection==='chat'&&selectedConversationId===row.id&&selectedInProject===project;
    const targets=row.project_id?[...projectOptions,{value:'remove-project',label:'移出当前项目',icon:<LogOut size={14}/>}]:projectOptions;
    const pinLabel=row.pinned?'取消置顶':'置顶',pinIcon=row.pinned?<PinOff size={14}/>:<Pin size={14}/>;
    const branch=BRANCH_SUFFIX.test(row.title);
    const editing=renaming?.id===row.id&&renamingInProject===project,changed=editing&&Boolean(name.trim())&&name.trim()!==renaming.title;
    if(editing)return <div className="sidebar-conversation" key={row.id}>
      <form className={`sidebar-rename-inline ${project?'project-thread':'conversation-row'}`} onSubmit={event=>{event.preventDefault();void submitRename();}}
        onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancelRename();}}}
        onBlur={event=>{if(!changed&&!event.currentTarget.contains(event.relatedTarget))cancelRename();}}>
        <input autoFocus aria-label="会话名称" maxLength={200} value={name} disabled={busy!==null} onFocus={event=>event.currentTarget.select()} onChange={event=>setName(event.target.value)}/>
        {changed&&<span className="sidebar-rename-inline__actions">
          <button type="submit" aria-label="保存名称" title="保存名称" disabled={busy!==null}><Check size={15}/></button>
          <button type="button" aria-label="取消重命名" title="取消" disabled={busy!==null} onClick={cancelRename}><X size={15}/></button>
        </span>}
      </form>
      {actionError&&<p role="alert" className="sidebar-rename-error">{actionError}</p>}
    </div>;
    return <div className="sidebar-conversation" key={row.id}>
    <button className={`${project?'project-thread':'conversation-row'}${active?' is-active':''}`} aria-current={active?'page':undefined} type="button" onClick={()=>openConversation(row.id,project)}>
      <ScrollingTitle>{branch?row.title.replace(BRANCH_SUFFIX,''):row.title}</ScrollingTitle>{branch&&<GitBranch className="sidebar-branch" size={14} strokeWidth={1.75} role="img" aria-label="分支"/>}{row.needs_input ? <span className="sidebar-needs-input">需要用户输入</span> : row.is_running && <LoaderCircle className="sidebar-running run-activity__spinner" size={14} role="img" aria-label="执行中"/>}
    </button>
    {/* 置顶等操作都在「…」菜单里。当前会话常显「…」；电脑上其它行悬停才出现，触屏上其它行不显示 */}
    {row.owner_id===currentUser.id&&<div className="sidebar-conversation-actions"><WorkbenchOptionMenu side="right" label={`${row.title}会话操作`} value={row.project_id??''} display={<MoreHorizontal size={16}/>} className="ai-project-menu sidebar-conversation-menu"
      disabled={busy!==null} options={[{value:'rename',label:'重命名',icon:<Pencil size={14}/>},{value:'pin',label:pinLabel,icon:pinIcon},
        {value:'projects',label:'项目',icon:<FolderClosed size={14}/>,children:targets,disabled:!targets.length||row.is_running||row.needs_input,title:row.is_running||row.needs_input?'工作结束后可以移动会话':undefined},
        {value:'archive',label:'归档',icon:<Archive size={14}/>} ]}
      onSelect={value=>{
        if(value==='rename'){setRenaming(row);setRenamingInProject(project);setName(row.title);setActionError('');}
        else if(value!==row.project_id)void update(row,value==='pin'?{pinned:!row.pinned}:value==='archive'?{archived:true}:{project_id:value==='remove-project'?null:value});
      }}/>
    </div>}
  </div>;
  };

  return (
    <>
      <button className="sidebar-backdrop" type="button" aria-hidden={!mobileOpen} tabIndex={-1} aria-label="关闭导航" onClick={onMobileClose} />
      <aside ref={navigation} className={mobileOpen ? "sidebar is-mobile-open" : "sidebar"} {...swipe}>
        <div className="sidebar__brand">
          <div className="brand-button">
            <BrandMark />
            <span className="brand-button__label">AI小组</span>
            {environment === "test" && <span className="environment-badge">测试</span>}
          </div>
          <div className="sidebar__brand-actions">
            <button className="sidebar-search" type="button" aria-label="全局搜索" onClick={onSearchOpen}><Search size={18} aria-hidden="true" /><span aria-hidden="true">搜索</span></button>
            <button className="icon-button sidebar__close" type="button" aria-label="关闭导航" onClick={onMobileClose}><X size={18} /></button>
          </div>
        </div>

        <nav className="primary-nav" aria-label="主要导航">
          {navItems.map(({id,label,icon})=><Fragment key={id}>
            {id==='workmanagement'?enabledModules.workbench&&workbenchStatuses.some(s=>s.id==='workmanagement'&&s.mode==='active')&&navLink(label,icon,!skillsOpen&&!fileLibraryOpen&&activeSection===id,()=>selectSection(id))
            :id==='knowledge'?(enabledModules.knowledge||enabledModules.library)&&navLink('资料库',icon,fileLibraryOpen||!skillsOpen&&activeSection==='knowledge',onLibraryOpen)
            :id==='workbench'&&airesultsOpen?enabledModules[id]&&airesultsNav(label,icon)
            :enabledModules[id]&&navLink(label,icon,!skillsOpen&&!fileLibraryOpen&&activeSection===id&&id!=='chat',()=>id==='chat'?onNewConversation():selectSection(id),false,id==='tasks'?taskReminder:null)}
            {id==='chat'&&(enabledModules.skills||enabledModules.mcp)&&onSkillsOpen&&navLink('插件',Puzzle,Boolean(skillsOpen),onSkillsOpen)}
          </Fragment>)}
        </nav>

        <div className="sidebar__scroll fading-scrollbar">
          {lockedModules.length>0&&<SidebarGroup title="未授权模块" expanded={lockedOpen} onToggle={()=>setLockedOpen(open=>!open)}
            hint={<span className="sidebar-group__hint" data-tooltip="授权后可使用" data-tooltip-tap tabIndex={0} role="img" aria-label="授权后可使用"><Info size={14} aria-hidden="true"/></span>}>
            {lockedModules.map(id=>{const {label,icon:Icon}=lockedNav[id];return <button key={id} type="button" className="nav-row sidebar-locked-row" disabled aria-label={`${label}（未授权）`}>
              <Icon size={18} strokeWidth={1.75} aria-hidden="true"/><span>{label}</span></button>;})}
          </SidebarGroup>}
          {enabledModules.chat && !(activeSection==="workbench"&&openedWorkbenchId) && <>
            {pinnedConversations.length>0&&<SidebarGroup title="置顶" expanded={pinnedOpen} onToggle={()=>setPinnedOpen(open=>!open)}>{pinnedConversations.map(row=>conversationRow(row))}</SidebarGroup>}
            <SidebarGroup title="项目" expanded={projectsOpen} onToggle={()=>setProjectsOpen(open=>!open)} action={<div className="sidebar-header-actions"><WorkbenchOptionMenu side="right" label="项目列表操作" value="" display={<MoreHorizontal size={16}/>} className="ai-project-menu sidebar-header-menu" options={[{value:'expand',label:'展开全部项目'},{value:'collapse',label:'收起全部项目'}]} onSelect={value=>{setProjectsOpen(true);setCollapsedProjects(value==='collapse'?projects.map(project=>project.id):[]);}}/><button className="sidebar-group__action" type="button" aria-label="新建项目" onClick={onProjectCreate}><Plus size={14} /></button></div>}>
            {dataState === "loading" && !projects.length && <p className="sidebar-empty">正在加载项目…</p>}
            {dataState === "error" && <p className="sidebar-empty sidebar-empty--error">项目刷新失败<button type="button" className="secondary-button" onClick={onDataRetry}>重试项目列表</button></p>}
            {dataState === "ready" && projects.length === 0 && <p className="sidebar-empty">暂无项目</p>}
            {projects.map((project) => {
              const expanded = !collapsedProjects.includes(project.id);
              const relatedConversations = recentConversations.filter((conversation) => conversation.project_id === project.id);
              const full=fullProjects.includes(project.id);
              return (
                <div className="project-entry" key={project.id}>
                  <div className="ai-project-nav-row">
                  <button className={expanded ? "project-row is-expanded" : "project-row"} type="button" aria-expanded={expanded} onClick={() => setCollapsedProjects(current=>expanded?[...current,project.id]:current.filter(id=>id!==project.id))}>
                    <ProjectMark icon={project.icon} color={project.color} size={18}/>
                    <ScrollingTitle>{project.title}</ScrollingTitle>
                  </button>
                  <div className="ai-project-nav-actions">
                    <WorkbenchOptionMenu side="right" label={`${project.title}项目操作`} value="" display={<MoreHorizontal size={16}/>} className="ai-project-menu"
                      header={<div className="ai-project-menu-summary"><strong><ProjectMark icon={project.icon} color={project.color}/>{project.title}</strong>
                        <p>{projectSummaries[project.id]?.conversationCount??'—'} 个会话 · {projectSummaries[project.id]?.taskCount==null?'任务暂不可用':`${projectSummaries[project.id].taskCount} 个任务`}
                          {Boolean(projectSummaries[project.id]?.runningCount)&&` · ${projectSummaries[project.id].runningCount} 个运行中`}</p></div>}
                      options={[{value:'details',label:'项目详情',icon:<PanelRight size={14}/>}]} onSelect={()=>{onProjectOpen(project.id);onMobileClose();}}/>
                    {project.owner_id===currentUser.id&&<button className="sidebar-group__action" type="button" aria-label={`在${project.title}中新建会话`} data-tooltip="新建会话"
                      onClick={()=>{onProjectNewConversation(project.id);onMobileClose();}}><SquarePen size={16}/></button>}
                  </div>
                  </div>
                  <div className="ui-collapse" data-open={expanded} inert={!expanded}><div>
                    <div className="project-thread-list">
                      {relatedConversations.length === 0 && <p className="sidebar-empty sidebar-empty--nested">暂无关联会话</p>}
                      {(full?relatedConversations:relatedConversations.slice(0,5)).map(row=>conversationRow(row,true))}
                      {relatedConversations.length>5&&<button className="sidebar-show-more" type="button" aria-label={`${full?'收起':'展开显示'}${project.title}会话`} onClick={()=>setFullProjects(current=>full?current.filter(id=>id!==project.id):[...current,project.id])}>{full?'收起显示':'展开显示'}</button>}
                    </div>
                  </div></div>
                </div>
              );
            })}
            </SidebarGroup>
            <SidebarGroup title="最近" expanded={recentOpen} onToggle={()=>setRecentOpen(open=>!open)} action={<div className="sidebar-header-actions"><WorkbenchOptionMenu side="right" label="最近列表操作" value="" display={<MoreHorizontal size={16}/>} className="ai-project-menu sidebar-header-menu" options={[{value:'archived',label:'已归档会话'}]} onSelect={onOpenArchived}/>{filterMenu}<button className="sidebar-group__action" type="button" aria-label="开启新聊天" data-tooltip="新聊天" onClick={onNewConversation}><SquarePen size={16}/></button></div>}>
            {dataState === "ready" && filteredRecent.length === 0 && <p className="sidebar-empty">{recentFilter==='chat'?'暂无聊天会话':recentFilter==='work'?'暂无工作会话':'暂无会话'}</p>}
            {filteredRecent.map(row=>conversationRow(row))}
            </SidebarGroup>
            {actionError&&!renaming&&<p role="alert" className="sidebar-empty sidebar-empty--error">{actionError}</p>}
          </>}
        </div>

        <div className="profile-area" onBlur={event=>{if(profileOpen&&!event.currentTarget.contains(event.relatedTarget))onProfileChange(false);}}>
          {profileOpen && (
            <div className="profile-menu" role="menu" aria-label="账户操作" onKeyDown={event=>{
              if(event.key==="Escape"||event.key==="Tab"){
                if(event.key==="Escape"){event.preventDefault();event.stopPropagation();}
                onProfileChange(false);profileTrigger.current?.focus();return;
              }
              moveMenuFocus(event,"[role=menuitem]");
            }} onClickCapture={()=>profileTrigger.current?.focus()}>
              <button role="menuitem" type="button" autoFocus onClick={onOpenProfile}><UserRound size={16} /><span>我的账号</span></button>
              <button role="menuitem" type="button" onClick={onOpenSettings}><Settings size={16} /><span>系统设置</span><span className="profile-menu__meta">Ctrl+,</span></button>
              <div className="profile-menu__divider" />
              <button className="is-danger" role="menuitem" type="button" onClick={() => void onLogout()}><LogOut size={16} /><span>退出登录</span></button>
            </div>
          )}
          <div className="profile-footer-actions"><button ref={profileTrigger} className="profile-trigger" type="button" aria-haspopup="menu" onClick={()=>onProfileChange(!profileOpen)} aria-expanded={profileOpen}>
            <UserAvatar user={currentUser} className="avatar" />
            <span className="profile-trigger__copy"><strong>{currentUser.display_name}</strong><small>{currentUser.department ?? (currentUser.is_system_admin ? "系统管理员" : "企业用户")}</small></span>
            {profileOpen ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button><button className="icon-button sidebar-feedback" type="button" data-tooltip={feedbackUnread === null ? "意见反馈 · 未读状态暂不可用" : "意见反馈"} aria-label={`意见反馈${feedbackUnread ? `，${feedbackUnread} 条未读` : ""}`} onClick={onFeedbackOpen}><MessageSquareMore size={18} />{feedbackUnread !== null && feedbackUnread > 0 && <span className="feedback-badge" role="status" aria-label={`${feedbackUnread} 条未读`}>{feedbackUnread > 99 ? "99+" : feedbackUnread}</span>}</button></div>
        </div>
      </aside>
      {renameLeave.confirmation}
    </>
  );
}

// 分支会话标题带「（分支）」后缀，侧栏窄时总被截掉；改在标题右侧放分支图标
const BRANCH_SUFFIX=/（分支）$/;

function SidebarGroup({ title, children, action, hint, expanded=true, onToggle }: { title: string; children: React.ReactNode; action?: React.ReactNode; hint?: React.ReactNode; expanded?:boolean; onToggle?:()=>void }) {
  return (
    <section className="sidebar-group">
      <header><h2>{onToggle?<button className="sidebar-group__toggle" type="button" aria-label={`${expanded?'收起':'展开'}${title}`} aria-expanded={expanded} onClick={onToggle}>{title}<ChevronDown size={14}/></button>:title}{hint}</h2>{action}</header>
      <div className="ui-collapse" data-open={expanded} inert={!expanded}><div>{children}</div></div>
    </section>
  );
}

function ScrollingTitle({ children }: { children: string }) {
  return (
    <span className="sidebar-scrolling-title" title={children} onPointerEnter={event=>{
      const node=event.currentTarget;const distance=Math.max(0,(node.firstElementChild?.scrollWidth??0)-node.clientWidth);
      node.style.setProperty('--title-scroll-duration',`${Math.max(3000,distance/24*1000)}ms`);
    }}>
      <span className="sidebar-scrolling-title__text">{children}</span>
    </span>
  );
}
