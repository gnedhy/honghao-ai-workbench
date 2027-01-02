import {TodoTitle} from './components/PageTabs';
import {TopBar} from './components/TopBar';
import {openPluginTab} from './chat/skillsData';
import {LibraryPartIcon} from './components/LibraryTabs';
import {Plug,Zap} from './icons';
import {createClientId} from './clientId';
import {openLibraryFolder} from './chat/libraryFolder';
import ProjectNew from './components/ProjectNew';
import {Bell} from './notices/Bell';
import type {PageKind,PageQuestion} from './chat/PageComposer';
import {keepCompanion} from './buddy/companion';
import {Perch} from './buddy/Perch';
import {AskedChats,askedOn,keepAsked} from './chat/AskedChats';
import {useHomeBar,markNotices,useNoticesPolling,useUnreadChats,type Notice} from './notices/notices';
import {ModuleAccess,mcpScopes,moduleAccess,workbenchAllowed} from './moduleAccess';
import {pollVisible} from './pollVisible';
import "./chat/pageAnswer.css";
import { confirmWorkbenchLeave } from "./components/interactionNavigation";
import {NoticeLineIcon} from './notices/NoticeIcon';
import {APP_ICONS} from './components/appIcons';
import {usePinnedApp} from './pinnedApp';
import {Lock} from "./icons";
import { Blank, NotRead } from "./components/Blank";
import { ComposerMove } from "./chat/ComposerMove";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fetchCurrentUser, fetchProjects, createProject, openTeamProject, saveTeamProjectLook, saveWorkManagementProject, renameProject, fetchServiceHealth, type ServiceConnection, type ServiceHealth, type ConversationUpdate } from "./api";
import { useBackPages, useBackStep, type Page } from "./components/backStep";
import { onDemand } from "./components/onDemand";
import { airesultsGo, airesultsLanding, airesultsQuery, airesultsTarget, entryWorkbench, updateDay, readEntryEarly, readOnce, workEntry } from "./entry";
import { SettingsDialog, type UiFontSize } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { PhoneNav, type NavItem } from "./components/PhoneNav";
import {retry} from "./chat/retry";
import {toast} from "./components/Toaster";
import {useSheetMode} from "./components/sheet";
import {askNews,pageNewsOf,useNews,useShownNews,useNewsPolling} from "./workbenchNews";
import type {SearchPick} from './components/SearchPanel';
import {WORK_SAVED} from './workbenches/workSaved';
import {beijingDay} from './workbenches/workManagementProgress';
import {useTeamState,projectPicksOf,TEAM,withTeam,daysLeft,dueText} from './teamState';
import type {FileVersion} from './chat/fileVersions';
import {ConversationScreen} from './screens/ConversationScreen';
import { WorkbenchScreen } from "./screens/WorkbenchScreen";
import type { Conversation, ConversationView, CurrentUser, ModuleStatus, Project, Section, TaskItem, WorkbenchId, WorkbenchPageChange, WorkbenchPages, WorkbenchStatus } from "./types";
import {firstWorkbenchPages,sectionNavigation,workbenches,workbenchContext,workbenchLabels} from "./workbenchRegistry";
import {useChatWorkspace} from "./chat/useChatWorkspace";
import {useKeyboardInset} from "./components/sheet";
import {useAppFeedback} from "./appFeedback";
import { finishBoot } from "./components/BootScreen";
import { PageState, WorkbenchLoading } from "./components/WorkbenchLayout";
import {PageFindSlot,findSlot} from './components/pageFindSlot';
import {mayAsk} from './chat/useChatWork';
import {useLibraryUpload} from './chat/libraryUpload';
import {LibraryNav,type LibraryView} from "./components/libraryNav";


type AppProps = {
  initialHealth: ServiceHealth | null;
  currentUser: CurrentUser;
  onLogout: () => Promise<void>;
  onUserChanged: (user: CurrentUser) => void;
  onPasswordChanged: (message: string) => void;
  onSessionInvalid?: () => void;
};

function afterLeave<Args extends unknown[]>(action:(...args:Args)=>void|Promise<void>) {
  return async (...args:Args)=>{if(await confirmWorkbenchLeave())await action(...args);};
}

/** 左滑返回时要回到的一页：key 判断是不是换了页，其余是回去时要恢复的内容。 */
type BackPage=Page&{section:Section;skills:boolean;library:LibraryView|null;workbench:WorkbenchId|null;pages:WorkbenchPages;conversation:string|null;task:string|null;fromProject:boolean;project:string|null;mode:'聊天'|'工作'};


const MODULE_IDS=sectionNavigation.map(item=>item.id);
const UI_FONT_SIZE_KEY = "honghao-ui-font-size";

function loadUiFontSize(): UiFontSize {
  try {
    const stored = window.localStorage.getItem(UI_FONT_SIZE_KEY);
    if (stored === "1" || stored === "2" || stored === "3" || stored === "4" || stored === "5") return Number(stored) as UiFontSize;
    if (stored === "small") return 1;
    if (stored === "standard") return 2;
    return 3;
  } catch { return 3; }
}

// 送审卡片（?go=ai-results-final&period=2026-12）：审核人只看这一页，不进系统其他地方。
const finalPeriod = airesultsGo === "ai-results-final" ? airesultsQuery.get("period") ?? "" : null;
// 核实卡片（?go=ai-results-check&id=…）：收到的同事只看这一页，填完就走。
const checkId = airesultsGo === "ai-results-check" ? airesultsQuery.get("id") ?? "" : null;
// 点开意见反馈才下载，给首屏让出体积；下载不到时收起，可以再点
const loadSearch = () => retry(() => import("./components/SearchPanel"));
const SearchPanel = lazy(loadSearch);
// 没下载到就先不请人选，下次打开再来
const loadWelcome = () => retry(() => import("./buddy/Welcome"));
const Welcome = lazy(() => loadWelcome().catch(() => ({default: WelcomeMissing as unknown as typeof import("./buddy/Welcome")["default"]})));
const FeedbackDialog = lazy(() => retry(() => import("./components/FeedbackDialog")).then(module => ({default: module.FeedbackDialog}), () => ({default: FeedbackMissing as unknown as typeof import("./components/FeedbackDialog")["FeedbackDialog"]})));
void import('./components/settle');
function FeedbackMissing({onClose}: {onClose: () => void}) { useEffect(() => { toast("意见反馈没有打开，可能是网断了，再点一次试试", {tone: "error"}); onClose(); }, [onClose]); return null; }
// AI工作不占首屏体积：登录后空闲时先下载好，点进去不用等；下载不到时在原位说明
const loadTaskBoard = () => retry(() => import("./screens/TaskBoardScreen"));
const TaskBoardScreen = onDemand(() => loadTaskBoard().then(module => module.TaskBoardScreen, () => TaskBoardMissing as unknown as typeof import("./screens/TaskBoardScreen")["TaskBoardScreen"]), ({todoSwitch,work:_,...chrome}) => <main className="app-main"><TopBar {...chrome} title="AI工作" titleSwitch={todoSwitch && <TodoTitle {...todoSwitch}/>}/><section className="workspace-layout workspace-layout--workbench is-module-open"><WorkbenchLoading skeleton="board" title="正在打开 AI工作" /></section></main>);
const PageComposer = onDemand(() => retry(() => import("./chat/PageComposer")).then(module => module.PageComposer));
const missing = (name: string) => () => <main className="app-main"><NotRead title={`${name}没有打开`} onRetry={() => window.location.reload()}/></main>;
const TaskBoardMissing = missing("AI工作"), LibraryMissing = missing("资料库"), SkillsMissing = missing("插件"), KnowledgeMissing = missing("第二大脑");
// 打开知识库才下载，给首屏让出体积
const FileLibrary=onDemand(()=>retry(()=>import('./chat/FileLibrary')).then(module=>module.default,()=>LibraryMissing as unknown as typeof import('./chat/FileLibrary')['default']),<main className="app-main"/>);
const Skills=onDemand(()=>retry(()=>import('./chat/Skills')).then(module=>module.default,()=>SkillsMissing as unknown as typeof import('./chat/Skills')['default']),<main className="app-main"/>);
const KnowledgeScreen = onDemand(() => retry(() => import("./screens/KnowledgeScreen")).then(module => module.KnowledgeScreen, () => KnowledgeMissing as unknown as typeof import("./screens/KnowledgeScreen")["KnowledgeScreen"]), <main className="app-main"><WorkbenchLoading title="正在打开第二大脑" /></main>);
const ReplyEntry = onDemand(() => import("./workbenches/airesultsReply").then(module => module.default), <WorkbenchLoading title="正在打开" />);
const FinalEntry = onDemand(() => import("./workbenches/airesultsFinal").then(module => module.default), <WorkbenchLoading title="正在打开终审结果" />);
// 知道要去哪一页，就先下载那一页；工作台的在 WorkbenchModuleSlot 里先下载
if (entryWorkbench) readEntryEarly(); else if (checkId !== null) void ReplyEntry.preload(); else if (finalPeriod !== null) void FinalEntry.preload();

function AppShell({ initialHealth, currentUser, onLogout, onUserChanged, onPasswordChanged, onSessionInvalid }: AppProps) {
  const sessionCallbacks=useRef({onUserChanged,onSessionInvalid});
  sessionCallbacks.current={onUserChanged,onSessionInvalid};
  const [moduleStatuses, setModuleStatuses] = useState<ModuleStatus[]>([]);
  const [moduleRegistryState, setModuleRegistryState] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => { if (currentUser.companion === null || currentUser.welcomed === false) void loadWelcome().catch(() => {}); }, [currentUser.companion, currentUser.welcomed]);
  const [registryRetry, setRegistryRetry] = useState(0);
  const enabledModules = useMemo(() => moduleAccess(currentUser,moduleStatuses), [moduleStatuses,currentUser]);
  const [feedbackAccess,setFeedbackAccess]=useState({chat:enabledModules.chat,revision:0});
  if(feedbackAccess.chat!==enabledModules.chat){
    // Revoke in-flight answer reads immediately; gaining access preserves ordinary feedback.
    setFeedbackAccess({chat:enabledModules.chat,revision:feedbackAccess.revision+Number(!enabledModules.chat)});
  }
  // 在页面上问的：卡片长在输入框上面；「去提问」以后，电脑开在右边，手机和窄窗口占满一屏
  const [answer,setAnswer]=useState<'card'|'closed'|'side'|'full'|null>(null),[askedAt,setAskedAt]=useState<Section>('workbench');
  const [selectedSection, setSection] = useState<Section | null>(entryWorkbench || airesultsGo === "apps" ? "workbench" : null);
  const section = selectedSection ?? (enabledModules.chat ? "chat" : "workbench");
  const [fileLibraryOpen,setFileLibraryOpen]=useState(false);
  const [libraryView,setLibraryView]=useState<LibraryView>("original");
  // 每个资料库页签各自保留搜索词，切换页签时互不影响。
  const [libraryQueries,setLibraryQueries]=useState<Record<LibraryView,string>>({knowledge:"",original:"",artifact:""});
  // 离开资料库后清空搜索词，与原先搜索状态随资料库卸载而重置的行为一致。
  const inLibrary=(fileLibraryOpen&&section==='chat')||section==='knowledge';
  const [wasInLibrary,setWasInLibrary]=useState(inLibrary);
  if(wasInLibrary!==inLibrary){setWasInLibrary(inLibrary);if(!inLibrary)setLibraryQueries({knowledge:"",original:"",artifact:""});}
  const [skillsOpen,setSkillsOpen]=useState(false);
  const [creationSkill,setCreationSkill]=useState<import('./chat/Skills').Skill|null>(null);
  const [starter,setStarter]=useState<string|null>(null),starterUsed=useCallback(()=>setStarter(null),[]);
  const [libraryFiles,setLibraryFiles]=useState<FileVersion[]|null>(null);
  const consumeLibraryFiles=useCallback(()=>setLibraryFiles(null),[]);
  const [profileOpen, setProfileOpen] = useState(false);
  // 搜索：peek 是悬停看一眼，移开就收；点了、打了字或按 Ctrl K 才留住
  const [search, setSearch] = useState<'peek'|'open'|null>(null);
  /** 断网时不知道建成没有：同一个项目再点一次用同一个编号，不会建出两个 */
  const projectTry=useRef<{same:string;key:string}|null>(null);
  // 空闲后先下载好，指上去立刻就开
  useEffect(() => { const timer = window.setTimeout(() => void loadSearch().catch(() => {}), 1500); return () => window.clearTimeout(timer); }, []);
  const openSearch = (peek: boolean) => { if (!peek) { setProfileOpen(false); setMobileOpen(false); } setSearch(now => peek ? now ?? 'peek' : 'open'); };
  const leaveSearch = () => setSearch(now => now === 'peek' ? null : now);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return;
      event.preventDefault(); setSearch(now => now === 'open' ? null : 'open');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const [mobileOpen, setMobileOpen] = useState(false);




  const selectedConversationIdRef = useRef<string | null>(null);
  const conversationViewRef = useRef<ConversationView>("new");
  const [settingsOpen, setSettingsOpen] = useState<'general'|'conversations'|'account'|'about'|null>(updateDay === null ? null : 'about'), [aboutDay, setAboutDay] = useState(updateDay ?? '');
  const [uiFontSize, setUiFontSize] = useState<UiFontSize>(loadUiFontSize);
  const [conversationView, setConversationView] = useState<ConversationView>("new");
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [projectSelectionId, setProjectSelectionId] = useState<string | null>(null);
  const [conversationMode, setConversationMode] = useState<"聊天" | "工作">("聊天");
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const [workbenchStatuses, setWorkbenchStatuses] = useState<WorkbenchStatus[]>([]);
  const [workbenchRegistryState, setWorkbenchRegistryState] = useState<"loading" | "ready" | "error">("loading");
  const [selectedWorkbenchId, setSelectedWorkbenchId] = useState<WorkbenchId>(entryWorkbench ?? "airesults");
  const [openedWorkbenchId, setOpenedWorkbenchId] = useState<WorkbenchId | null>(entryWorkbench);
  const [workbenchPages, setWorkbenchPages] = useState<WorkbenchPages>({...firstWorkbenchPages,airesults:airesultsTarget ?? firstWorkbenchPages.airesults,...(workEntry?{workmanagement:"arrange"}:{})});
  const setWorkbenchPage:WorkbenchPageChange = (id,page) => setWorkbenchPages(pages=>({...pages,[id]:page}));
  const [knowledgeId,setKnowledgeId]=useState(''),knowledgeOpened=useCallback(()=>setKnowledgeId(''),[]);
  const [knowledgeQuote,setKnowledgeQuote]=useState<string|null>(null),knowledgeQuoted=useCallback(()=>setKnowledgeQuote(null),[]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  // 从通知、搜索点进来，要在 AI工作里打开的那一件
  const [aiTarget,setAiTarget]=useState<{id:string}|null>(null);

  // 新建项目的小弹窗：挨着点的那个按钮；从某段聊天里建的，建好就把那段聊天归进去
  const [newProject,setNewProject]=useState<{mine:boolean;at?:Element;chat?:string}|null>(null);
  // 正开着哪个项目的页面
  const [projectPageId,setProjectPageId]=useState<string|null>(null);
  const [bootHealth] = useState(initialHealth); // 只认打开主界面那一刻的结果，之后变化不打断自己的检查
  const [serviceConnection, setServiceConnection] = useState<ServiceConnection>(bootHealth ? { state: "online", health: bootHealth } : { state: "checking" });
  const permissions = JSON.stringify([currentUser.is_system_admin, currentUser.ai_enabled, currentUser.scope_levels,currentUser.disabled_workbenches]);
  const questionScope = JSON.stringify([currentUser.id, permissions, enabledModules.chat, enabledModules.tasks]);
  const [history, setHistory] = useState(() => ({scope: questionScope, questions: new Map<string, {draft: string}>()}));
  if (history.scope !== questionScope) setHistory({scope: questionScope, questions: new Map()});
  const priorQuestions = history.questions;
  const started=useRef<string|null>(null); // 刚由新聊天变成的会话，和原来算同一页
  const workspace = useChatWorkspace(currentUser.id,permissions+JSON.stringify(enabledModules),enabledModules.chat,enabledModules.tasks,serviceConnection.state==='online',conversationView,selectedConversationId,value=>{
    if(value.conversation && conversationViewRef.current==='new' && selectedConversationIdRef.current===null){
      started.current=value.conversation.id;
      setSelectedConversationId(value.conversation.id);
      setProjectSelectionId(value.conversation.project_id ? value.conversation.id : null);
      setConversationView('existing');
    }
    if(value.task)setSelectedTaskId(value.task.id);
  },()=>onSessionInvalid?.());
  const {projects:storedProjects,conversations,tasks,projectAssociation,state:workbenchDataState}=workspace;
  useEffect(()=>{if(!enabledModules.chat){setNewProject(null);setSelectedConversationId(null);setConversationView('new');setCurrentProjectId(null);}if(!enabledModules.tasks)setSelectedTaskId(null);},[enabledModules.chat,enabledModules.tasks]);
  useEffect(() => {
    if (!enabledModules.library) {setFileLibraryOpen(false);setLibraryFiles(null);}
    if (!enabledModules.skills) setCreationSkill(null);
    if (!enabledModules.skills && !enabledModules.mcp) setSkillsOpen(false);
  }, [enabledModules.library,enabledModules.skills,enabledModules.mcp]);
  // 聊天里交给 AI 的事在那段聊天里有卡片，搜索和项目里不再单独列一遍
  const chats=useMemo(()=>conversations.filter(row=>!row.origin_conversation_id),[conversations]);
  const visibleWorkbenchStatuses = workbenchStatuses.filter(item => workbenchAllowed(currentUser,item.id));
  // 进入某个工作台（侧栏切换、首页卡片共用）；传 null 回工作台首页。只有已启用的工作台能进入，其余停在首页并选中。
  const enterWorkbench = afterLeave((id: WorkbenchId | null) => {
    if (id) setSelectedWorkbenchId(id);
    setOpenedWorkbenchId(id && visibleWorkbenchStatuses.some(item => item.id === id && item.mode === "active") ? id : null);
  });
  // 没有聊天权限、又只有一个可用工作台时，登录后直接打开它，侧栏展开它的页面；只在首次落地时做一次。
  const landedWorkbench = useRef(Boolean(entryWorkbench));
  useEffect(() => {
    if (landedWorkbench.current || moduleRegistryState !== "ready" || workbenchRegistryState !== "ready") return;
    landedWorkbench.current = true;
    const active = visibleWorkbenchStatuses.filter(item => item.mode === "active");
    if (!enabledModules.chat && enabledModules.workbench && selectedSection === null && active.length === 1) {
      // 固定在工作台：之后补授权聊天只多出侧栏入口，不把正在看的页面切走
      setSection("workbench");
      setSelectedWorkbenchId(active[0].id);
      setOpenedWorkbenchId(active[0].id);
    }
  }, [moduleRegistryState, workbenchRegistryState, visibleWorkbenchStatuses, enabledModules.chat, enabledModules.workbench, selectedSection]);
  useNewsPolling(enabledModules.workbench&&visibleWorkbenchStatuses.some(item=>item.id==='airesults'&&item.mode==='active')&&(currentUser.is_system_admin||(currentUser.scope_levels.airesults??0)>=3)?currentUser.id:null);
  const workbenchViewState = workbenchRegistryState === "error" && visibleWorkbenchStatuses.length ? "ready" : workbenchRegistryState;
  const {feedbackOpen,feedbackDraft,feedbackUnread,openFeedback,closeFeedback,setFeedbackDraft,refreshUnread}=useAppFeedback(currentUser.id);

  const activeWorkbenchId = (section === "workbench" || answer==='full'&&askedAt==='workbench') && enabledModules.workbench && openedWorkbenchId === selectedWorkbenchId && workbenchViewState === "ready" && visibleWorkbenchStatuses.some(item => item.id === openedWorkbenchId && item.mode === "active") ? openedWorkbenchId : null;

  // 聊天占满一屏时，下面还是原来那一页
  const place=answer==='full'?askedAt:section,findable=place==='knowledge'||place==='chat'&&(skillsOpen||fileLibraryOpen)||place==='workbench'&&(!activeWorkbenchId||activeWorkbenchId==='airesults'&&['cases','manage'].includes(workbenchPages.airesults));
  const answerAllowed=(place!=='chat'||findable)&&enabledModules.chat&&!workspace.denied;
  const pageContext=activeWorkbenchId?workbenchContext(activeWorkbenchId,workbenchPages):'';
  useEffect(()=>{if(!answerAllowed&&answer!==null)setAnswer(null);},[answerAllowed,answer]);
  const closeAnswer=()=>setAnswer('closed');
  const roomForSide=()=>matchMedia('(min-width: 1080px)').matches;
  const openAnswer=()=>{if(roomForSide())setAnswer('side');else {setSection('chat');setAnswer('full');}};
  /** 从 AI工作去看来源聊天：看完回来，右边不留聊天 */
  const visiting=useRef(false);
  const leaveFull=()=>{const visit=visiting.current;visiting.current=false;setSection(askedAt);setAnswer(!visit&&roomForSide()?'side':'closed');};
  const selectedConversation = conversations.find((conversation) => conversation.id === selectedConversationId) ?? null;

  const conversationTasks=tasks.filter(task=>task.conversation_id===selectedConversationId);
  const conversationTask=conversationTasks.find(task=>task.id===selectedTaskId)??(conversationTasks.length===1?conversationTasks[0]:null);
  const conversationTitle = selectedConversation?.title ?? "新聊天";
  const conversationProjectId = conversationView === "existing" ? selectedConversation?.project_id ?? null : currentProjectId;


  useLayoutEffect(() => {
    document.documentElement.dataset.fontSize = String(uiFontSize);
    try { window.localStorage.setItem(UI_FONT_SIZE_KEY, String(uiFontSize)); } catch { /* The preference remains active for this session. */ }
  }, [uiFontSize]);

  useEffect(() => {
    selectedConversationIdRef.current = selectedConversationId;
    conversationViewRef.current = conversationView;
  }, [conversationView, selectedConversationId]);

  useEffect(() => {
    if (moduleRegistryState !== "ready") return;
    if (!enabledModules[section]) {
      const fallback = MODULE_IDS.find((id) => enabledModules[id]);
      if (fallback) setSection(fallback);
    }
  }, [enabledModules, moduleRegistryState, section]);

  useEffect(() => {
    if (bootHealth) return; // 打开页面时已经查过，不再查第二遍
    const controller = new AbortController();
    const retryDelays = [0, 300, 900, 1800];
    let retryTimer: number | null = null;

    const checkService = (attempt: number) => {
      fetchServiceHealth(controller.signal)
        .then((health) => { if (!controller.signal.aborted) setServiceConnection({ state: "online", health }); })
        .catch((error: unknown) => {
          if (controller.signal.aborted || error instanceof DOMException && error.name === "AbortError") return;
          const nextAttempt = attempt + 1;
          if (nextAttempt < retryDelays.length) {
            retryTimer = window.setTimeout(() => checkService(nextAttempt), retryDelays[nextAttempt]);
          } else {
            setServiceConnection({ state: "offline" });
          }
        });
    };

    checkService(0);
    return () => {
      controller.abort();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [bootHealth]);

  useEffect(() => {
    if (serviceConnection.state !== "online") {
      if (serviceConnection.state === "offline") setModuleRegistryState("error");
      return;
    }

    const controller = new AbortController();
    let busy = false;
    const refresh = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const [statuses,user] = await Promise.all([readOnce("modules",controller.signal),fetchCurrentUser(controller.signal)]);
        if (!controller.signal.aborted) {
          sessionCallbacks.current.onUserChanged(user);
          setModuleStatuses(statuses);
          setModuleRegistryState("ready");
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setModuleRegistryState("error");
          if ((error as {status?:number}).status === 401) sessionCallbacks.current.onSessionInvalid?.();
        }
      } finally { busy = false; }
    };
    pollVisible(refresh,15000,controller.signal);
    window.addEventListener('focus',refresh,{signal:controller.signal});
    return () => controller.abort();
  }, [serviceConnection.state, permissions, registryRetry]);

  useEffect(() => {
    if (!enabledModules.workbench) {
      setWorkbenchStatuses([]);
      setWorkbenchRegistryState("loading");
      return;
    }
    if (serviceConnection.state !== "online") {
      if (serviceConnection.state === "offline") setWorkbenchRegistryState("error");
      return;
    }

    const controller = new AbortController();
    readOnce("workbenches",controller.signal)
      .then((statuses) => { if (!controller.signal.aborted) { setWorkbenchStatuses(statuses); setWorkbenchRegistryState("ready"); } })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && !(error instanceof DOMException && error.name === "AbortError")) setWorkbenchRegistryState("error");
      });
    return () => controller.abort();
  }, [enabledModules.workbench, serviceConnection.state, permissions, registryRetry]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || document.querySelector("dialog[open],:popover-open")) return;
      if (profileOpen) setProfileOpen(false);
      else if (mobileOpen) setMobileOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [profileOpen,mobileOpen]);
  useKeyboardInset();

  const closeNavigation = useCallback(()=>setMobileOpen(false),[]);
  const inConversation=section==='chat'&&(answer==='full'||!skillsOpen&&!fileLibraryOpen);
  const libraryUpload=useLibraryUpload(currentUser.id,fileLibraryOpen&&enabledModules.library,workspace.handleLost);
  const openNavigation = () => setMobileOpen(true);

  const runtimeEnvironment = serviceConnection.state === "online" ? serviceConnection.health.environment : null;
  // 页面正显示着的数字，栏目上不再重复提醒；聊天占满一屏时照常提醒
  const shownNews=useShownNews(),pageNews=pageNewsOf(useNews(),section==='workbench'?shownNews:''),feedbackNews=feedbackOpen&&feedbackUnread?0:feedbackUnread;
  const screenChrome = {
    navNews: feedbackNews?`意见反馈 ${feedbackNews} 条未读`:undefined,
    onOpenNavigation: openNavigation,
    moduleMode: moduleStatuses.find((module) => module.id === section)?.mode ?? "off" as const,
    environment: runtimeEnvironment,
  };

  const openConversation=(id:string,taskId?:string,fromProject=false)=>{showSection('chat');setConversationView('existing');setSelectedConversationId(id);setProjectSelectionId(fromProject?id:null);setSelectedTaskId(taskId??null);setConversationMode(taskId||conversations.find(row=>row.id===id)?.mode==='work'?'工作':'聊天');};
  /** page 为真打开项目页；为假直接开始写，只带着项目 */
  const newConversation=(projectId:string|null=null,page=Boolean(projectId))=>{workspace.discardDraft();showSection('chat');setConversationView('new');setSelectedConversationId(null);setSelectedTaskId(null);setCurrentProjectId(projectId);setProjectPageId(page?projectId:null);setConversationMode('聊天');};
  const openAi=(id:string)=>{if(section!=='tasks')showSection('tasks');else setAnswer(view=>view==='card'?'closed':view);setAiTarget({id});};
  // 提示条上的「撤销」隔几秒才点，按编号取当时最新的一份再改
  const latestChats=useRef(chats);latestChats.current=chats;
  const changeConversation=async(listed:Conversation,changes:ConversationUpdate)=>{
    if(changes.project_id?.startsWith(TEAM)){const place=await openTeamProject(changes.project_id.slice(TEAM.length),currentUser.id);workspace.projectSaved(place);changes={...changes,project_id:place.id};}
    const row=latestChats.current.find(item=>item.id===listed.id)??listed;
    if(changes.project_id!==undefined&&row.id===selectedConversationId){
      const saved=await projectAssociation.change(row,changes.project_id);
      if(saved&&changes.project_id===null)setProjectSelectionId(current=>current===row.id?null:current);
      return saved;
    }
    if(changes.archived&&row.id===selectedConversationId&&!await confirmWorkbenchLeave())return false;
    const saved=await workspace.changeConversation(row,changes);
    if(changes.archived&&saved.archived&&saved.id===selectedConversationId)newConversation();
    return true;
  };
  const removeConversation=async(row:Conversation)=>{
    await workspace.removeConversation(row);
    if(row.id===selectedConversationId)newConversation();

    return true;
  };

  const showSection = (next: Section) => {
    setAnswer(null);
    setSection(next);
    setFileLibraryOpen(false);setSkillsOpen(false);
    setOpenedWorkbenchId(null);
    setProfileOpen(false);
    setMobileOpen(false);
  };

  function changeWorkbenchPage<Args extends unknown[]>(change:(...args:Args)=>void) {
    return afterLeave((...args:Args)=>{setAnswer(view=>view==='card'?'closed':view);change(...args);});
  }
  // 资料库：文件、成果（library 模块）与知识（knowledge 模块）共用一个入口和页签。
  const openLibrary=async(target?:LibraryView)=>{
    let next=target??libraryView;
    if(next==='knowledge'&&!enabledModules.knowledge)next='original';
    if(next!=='knowledge'&&!enabledModules.library)next='knowledge';
    const inside=(fileLibraryOpen&&!skillsOpen)||section==='knowledge';
    if(!inside&&section!=='chat'&&!await confirmWorkbenchLeave())return;
    setLibraryView(next);
    if(next==='knowledge'){if(section!=='knowledge')showSection('knowledge');}
    else if(!fileLibraryOpen||section!=='chat'){showSection('chat');setFileLibraryOpen(true);}
  };
  // 左滑（浏览器后退）：先关侧栏、面板和页面上的回答，再回上一页；弹窗在各自打开时登记
  useBackStep(mobileOpen,()=>setMobileOpen(false));
  useBackStep(mobileOpen&&profileOpen,()=>setProfileOpen(false));

  useBackStep(answer==='card'||answer==='side',closeAnswer);
  useBackStep(answer==='full',leaveFull);
  const inWorkbench=place==='workbench',libraryShown=section==='knowledge'?'knowledge':section==='chat'&&fileLibraryOpen?libraryView:null;
  const conversationShown=place==='chat'&&!libraryShown&&!skillsOpen&&conversationView==='existing'?selectedConversationId:null;
  const workbenchShown=inWorkbench?activeWorkbenchId:null;
  useBackPages<BackPage>(currentUser.id,moduleRegistryState==='ready'&&(!inWorkbench||workbenchRegistryState!=='loading'),{
    key:[inWorkbench?'workbench':libraryShown?'library':place,!inWorkbench&&!libraryShown&&skillsOpen?'skills':'',workbenchShown&&workbenchShown+'/'+workbenchPages[workbenchShown],conversationShown].join('|'),
    section:place,skills:!inWorkbench&&skillsOpen,library:libraryShown,workbench:workbenchShown,pages:workbenchPages,
    conversation:conversationShown,task:selectedTaskId,fromProject:projectSelectionId===conversationShown,project:currentProjectId,mode:conversationMode,
  },from=>{
    const same=Boolean(conversationShown)&&started.current===conversationShown&&from.section==='chat'&&!from.conversation;
    if(same)started.current=null;
    return same;
  },page=>{
    if(page.section==='chat'&&!page.skills&&!page.library){
      if(page.conversation)openConversation(page.conversation,page.task??undefined,page.fromProject);
      else {newConversation(page.project);setConversationMode(page.mode);}
      return;
    }
    showSection(page.section);
    if(page.library){setLibraryView(page.library);setFileLibraryOpen(page.section==='chat');}
    setSkillsOpen(page.skills);
    if(page.workbench){setSelectedWorkbenchId(page.workbench);setOpenedWorkbenchId(page.workbench);setWorkbenchPages(pages=>({...pages,[page.workbench!]:page.pages[page.workbench!]}));}
  },page=>enabledModules[page.section]&&(!page.conversation||conversations.some(row=>row.id===page.conversation&&!row.archived))&&(!page.workbench||visibleWorkbenchStatuses.some(row=>row.id===page.workbench&&row.mode==='active')));
  // 主导航：侧栏和手机底部导航共用。「待办」是团队工作和 AI工作；其余工作台都从「应用」进。
  const teamOpen=visibleWorkbenchStatuses.some(row=>row.id==='workmanagement'&&row.mode==='active'),inTodo=section==='tasks'||section==='workbench'&&activeWorkbenchId==='workmanagement';
  const goTodo=afterLeave((to:'team'|'ai')=>{if(to==='ai'){showSection('tasks');return;}showSection('workbench');setSelectedWorkbenchId('workmanagement');setOpenedWorkbenchId('workmanagement');});
  const pinnedId=usePinnedApp(currentUser.id),pinnedApp=pinnedId==='airesults'&&enabledModules.workbench&&visibleWorkbenchStatuses.some(row=>row.id===pinnedId&&row.mode==='active')?pinnedId:null;
  const navItems:NavItem[]=([
    enabledModules.chat&&{id:'home',label:'主页',active:inConversation&&conversationView==='new'&&!(projectPageId&&projectPageId===currentProjectId),go:afterLeave(()=>newConversation())},
    (enabledModules.workbench&&teamOpen||enabledModules.tasks)&&{id:'todo',label:'待办',active:inTodo,go:()=>{if(!inTodo)void goTodo(teamOpen?'team':'ai');}},
    (enabledModules.knowledge||enabledModules.library)&&{id:'library',label:'资料库',active:inLibrary&&!skillsOpen,go:()=>void openLibrary()},
    (enabledModules.skills||enabledModules.mcp)&&{id:'plugins',label:'插件',active:skillsOpen,go:async()=>{if(section!=='chat'&&!await confirmWorkbenchLeave())return;showSection('chat');setSkillsOpen(true);}},
    pinnedApp&&{id:pinnedApp,label:workbenchLabels[pinnedApp],active:section==='workbench'&&activeWorkbenchId===pinnedApp,go:afterLeave(()=>{showSection('workbench');setSelectedWorkbenchId(pinnedApp);setOpenedWorkbenchId(pinnedApp);})},
    enabledModules.workbench&&{id:'apps',label:'应用',active:section==='workbench'&&!inTodo&&!(pinnedApp&&activeWorkbenchId===pinnedApp),go:afterLeave(()=>showSection('workbench'))},
  ] as (NavItem|false|null)[]).filter(item=>!!item);
  const todoSwitch=inTodo&&teamOpen&&enabledModules.tasks?{value:section==='tasks'?'ai' as const:'team' as const,go:goTodo}:undefined;
  const phone=useSheetMode(),[asking,setAsking]=useState<PageQuestion|null>(null),[unsent,setUnsent]=useState(false);
  const unreadChats=useUnreadChats();
  useNoticesPolling(currentUser.id,conversationShown??(answer&&answer!=='closed'&&conversationView==='existing'?selectedConversationId:null));
  const onNotice=afterLeave(async(notice:Notice)=>{
    const {task,nodes,conversation,page,day}=notice.target;
    void markNotices([notice.id]);
    if(notice.kind==='update'){setAboutDay(day??'');setSettingsOpen('about');return;}
    if(notice.kind==='task'&&task&&enabledModules.tasks){openAi(task);return;}
    if(conversation){openConversation(conversation);return;}
    if(notice.kind==='award'){setWorkbenchPages(pages=>({...pages,airesults:page??'review'}));showSection('workbench');setSelectedWorkbenchId('airesults');setOpenedWorkbenchId('airesults');return;}
    const {arrival}=await import('./workbenches/workManagementShared');
    arrival.taskId=task;arrival.atNodes=nodes;
    showSection('workbench');setSelectedWorkbenchId('workmanagement');setOpenedWorkbenchId('workmanagement');setWorkbenchPages(pages=>({...pages}));
  });
  // 铃铛在哪：主页写在输入框下面，聊天里在右上角，别的页面在下面
  const composerPage:PageKind|null=!enabledModules.chat||workspace.denied?null:section==='tasks'?'task':section!=='workbench'?null:activeWorkbenchId==='workmanagement'?'team':activeWorkbenchId==='airesults'&&!findable?'award':null;
  // 还没发出去就收起或者去了别处，这句不再自己发
  useEffect(()=>{if(asking&&(answer===null||answer==='closed'))setAsking(null);},[asking,answer]);
  const askHere=(question:PageQuestion)=>{
    workspace.discardDraft();setSelectedConversationId(null);setConversationView('new');setSelectedTaskId(null);setCurrentProjectId(null);setConversationMode('聊天');
    setAskedAt(section);
    if(!findable)setAnswer('card');else if(roomForSide())setAnswer('side');else {setSection('chat');setAnswer('full');}
    if(question.files.length)setLibraryFiles(question.files);
    setAsking(question);
  };
  // 在哪一页问的，收起来以后还能从那一页接着聊
  // 成果共享的几个栏目算同一处，在案例库问的，回概览也能接着聊
  const chatPlace=composerPage??(!findable?null:place==='knowledge'?'knowledge':place==='workbench'?activeWorkbenchId?'award':'apps':skillsOpen?'plugins':'library');
  const askedPage=useRef<string|null>(null);if(chatPlace&&answer!=='full')askedPage.current=chatPlace;
  useEffect(()=>{if(askedPage.current&&answer&&answer!=='closed'&&conversationView==='existing'&&selectedConversationId)keepAsked(askedPage.current,selectedConversationId);},[answer,conversationView,selectedConversationId,workspace.messages.length]);
  const continueChat=(chat:string)=>{
    setConversationView('existing');setSelectedConversationId(chat);setSelectedTaskId(null);setConversationMode('聊天');setAskedAt(section);openAnswer();
  };
  /** 从 AI工作去看是在哪段聊天里交代的：聊天占满一屏，左上角能回来；那张卡亮一下 */
  const openSource=(task:TaskItem)=>{
    const origin=task.origin_conversation_id,chat=origin??task.conversation_id;visiting.current=true;
    setConversationView('existing');setSelectedConversationId(chat);setSelectedTaskId(origin?null:task.id);setConversationMode(origin?'聊天':'工作');setAskedAt('tasks');setSection('chat');setAnswer('full');
    let tries=0;const find=()=>{const card=[...document.querySelectorAll<HTMLElement>(`.chat-work[data-task="${CSS.escape(task.id)}"]`)].at(-1);if(!card){if(++tries<40)setTimeout(find,150);return;}
      card.scrollIntoView({block:'center'});const ring=(color:string)=>`0 0 0 2px ${color}`;card.animate([{boxShadow:ring(getComputedStyle(card).getPropertyValue('--ds-accent')),borderRadius:'var(--ds-radius-float)'},{boxShadow:ring('transparent'),borderRadius:'var(--ds-radius-float)'}],{duration:matchMedia('(prefers-reduced-motion: reduce)').matches?1:1400});};
    if(origin)setTimeout(find,300);
  };
  // 页面里的按钮把一句话交给聊天（成果详情的「问问怎么做的」）
  const askNow=useRef(askHere);askNow.current=askHere;
  useEffect(()=>{const ask=(event:Event)=>{if(enabledModules.chat)void afterLeave(()=>askNow.current({text:(event as CustomEvent<string>).detail,files:[],selection:undefined}))();};window.addEventListener('ask-here',ask);return()=>window.removeEventListener('ask-here',ask);},[enabledModules.chat]);
  // 从侧栏、搜索进团队工作的某一页或某件任务
  const openWork=async({taskId,page,person,pulse,project}:{taskId?:string;/** 打开项目页，展开这一个 */project?:string;/** 到看板后让哪张卡片鼓一下 */pulse?:string;page?:string;person?:string;})=>{
    const {arrival}=await import('./workbenches/workManagementShared');arrival.taskId=taskId;arrival.person=person;arrival.pulse=pulse;arrival.project=project;
    showSection('workbench');setSelectedWorkbenchId('workmanagement');setOpenedWorkbenchId('workmanagement');setWorkbenchPages(pages=>({...pages,...(page?{workmanagement:page as WorkbenchPages['workmanagement']}:{})}));
  };
  const team=useTeamState(teamOpen,section==='workbench'&&activeWorkbenchId==='workmanagement');
  const teamProjects=useMemo(()=>(team?.projects??[]).filter(row=>!row.ended).map(row=>({id:row.id,title:row.name,icon:row.icon||undefined,color:row.color||undefined})),[team]);
  const projects=useMemo(()=>withTeam(storedProjects,team),[storedProjects,team]),projectPicks=useMemo(()=>projectPicksOf(projects,team,currentUser.id),[projects,team,currentUser.id]);
  const mine=(team?.tasks??[]).filter(row=>row.owner_user_id===currentUser.id&&row.stage!=='已完成'),dueNow=mine.filter(row=>{const left=daysLeft(row.due);return left!==null&&left<=0;}).sort((a,b)=>daysLeft(a.due)!-daysLeft(b.due)!);
  const teamTodo=new Set([...dueNow,...(team?.tasks??[]).filter(row=>row.stage==='待验收'&&row.can_review)].map(row=>row.id)).size,aiTodo=tasks.filter(row=>row.plan_ready||row.status==='waiting'||row.status==='review').length;
  const flies:Parameters<typeof Sidebar>[0]['flies']={
    library:[{title:'资料库',rows:([['original','文件',enabledModules.library],['artifact','成果',enabledModules.library],['knowledge','第二大脑',enabledModules.knowledge]] as const).filter(row=>row[2]).map(([view,label])=>({key:view,label,icon:<LibraryPartIcon view={view}/>,go:()=>void openLibrary(view)}))}],
    plugins:[{title:'插件',rows:([['skills','技能',enabledModules.skills],['links','连接器',enabledModules.mcp]] as const).filter(row=>row[2]).map(([tab,label])=>({key:tab,label,icon:tab==='skills'?<Zap size={20}/>:<Plug size={20}/>,go:()=>{openPluginTab(tab);void navItems.find(item=>item.id==='plugins')?.go();}}))}],
    todo:[{title:'待办',rows:[...(teamOpen?[{key:'team',label:'团队工作',meta:teamTodo?`要处理 ${teamTodo}`:'',icon:<NoticeLineIcon kind="team"/>,go:afterLeave(()=>openWork({}))}]:[]),...(enabledModules.tasks?[{key:'ai',label:'AI工作',meta:aiTodo?`要处理 ${aiTodo}`:'',icon:<NoticeLineIcon kind="task"/>,go:afterLeave(()=>showSection('tasks'))}]:[])]},
      ...(dueNow.length?[{title:'今天要做的',rows:dueNow.slice(0,3).map(row=>({key:row.id,label:row.title,meta:dueText(row.due),late:daysLeft(row.due)!<0,go:afterLeave(()=>openWork({taskId:row.id}))}))}]:[])],
    apps:[{title:'应用',rows:visibleWorkbenchStatuses.flatMap(status=>{const row=workbenches.find(item=>item.id===status.id);return row&&status.mode!=='off'&&row.id!=='workmanagement'?[{key:row.id,label:row.title,icon:APP_ICONS[row.id].line,go:afterLeave(()=>{showSection('workbench');setSelectedWorkbenchId(row.id);setOpenedWorkbenchId(row.id);})}]:[];})}],
  };
  const createTask=async(draft:NonNullable<typeof import('./workbenches/workManagementShared').arrival.draft>)=>{
    const {arrival}=await import('./workbenches/workManagementShared');arrival.draft=draft;
    showSection('workbench');setSelectedWorkbenchId('workmanagement');setOpenedWorkbenchId('workmanagement');setWorkbenchPages(pages=>({...pages}));
  };
  // 搜到的东西点了去哪里：侧栏搜索和应用页的搜索共用
  const pickFound=afterLeave((pick:SearchPick)=>{
    if(pick.kind==='file'){newConversation();setLibraryFiles([pick.file]);}
    else if(pick.kind==='chat')openConversation(pick.id);
    else if(pick.kind==='project')newConversation(pick.id);
    else if(pick.kind==='todo')void openWork({taskId:pick.id});
    else if(pick.kind==='task')openAi(pick.id);
    else if(pick.kind==='person')void openWork({page:'arrange',person:pick.id});
    else if(pick.kind==='skill'){newConversation(pick.skill.project_id,false);setCreationSkill(pick.skill);}
    else if(pick.kind==='app'){showSection('workbench');setSelectedWorkbenchId(pick.id as WorkbenchId);setOpenedWorkbenchId(pick.id as WorkbenchId);}
    else {setLibraryView('knowledge');showSection('knowledge');setKnowledgeId(pick.id);}
  });
  // 资料库、插件、应用这几页，底部是「搜这一页」
  const findPage=!workspace.denied&&answer!=='full'&&findable;
  // 在搜索框里写的是问题或要做的事：换成输入框，从那里出卡片或去提问
  const [found,setFound]=useState<string|null>(null);
  useEffect(()=>{setFound(null);if(!findPage||!enabledModules.chat)return;findSlot.said=text=>{if(!mayAsk(text))return false;setFound(text);return true;};return()=>{findSlot.said=undefined;};},[findPage,section,skillsOpen,fileLibraryOpen,enabledModules.chat]);
  const findChats=enabledModules.chat&&chatPlace&&(answer===null||answer==='closed')?askedOn(chatPlace,chats):[];
  const findDock=found===null?<PageFindSlot>{findChats.length>0&&<AskedChats page={chatPlace!} rows={findChats} unread={unreadChats} onOpen={continueChat}/>}</PageFindSlot>:<PageComposer key="find" page="find" start={found} onClose={()=>setFound(null)} arranges={teamOpen} user={currentUser} projects={projects} works={enabledModules.tasks&&workspace.tasksAvailable} away={false} asked={[]} unread="" onContinue={()=>{}}
    onAsk={question=>{setFound(null);afterLeave(askHere)(question);}} onStarted={()=>void workspace.reload().catch(()=>{})} onMore={afterLeave(createTask)} onLost={workspace.handleTaskLost}/>;
  /** 团队项目：取自己在里面的归处，page 为真打开项目页，为假直接开始聊 */
  const openTeamPlace=async(id:string,page:boolean)=>{try{const place=await openTeamProject(id,currentUser.id);workspace.projectSaved(place);newConversation(place.id,page);}catch{toast('没有打开，再试一次',{tone:'error'});}};
  const lookTeam=async(id:string,look:Pick<Project,'icon'|'color'>)=>{await saveTeamProjectLook(id,look);window.dispatchEvent(new Event(WORK_SAVED));};
  const changeProject=async(project:Project,{title,...changes}:Pick<Project,'icon'|'color'|'removed'>&{title?:string})=>{
    const saved=await renameProject(project,title??project.title,changes).catch(async error=>{
      // 移除和放回：可能已经办成，只是结果没传回来，以服务器为准
      const now=changes.removed===undefined?undefined:(await fetchProjects(undefined,currentUser.id).catch(()=>[])).find(row=>row.id===project.id);
      if(!now||now.removed!==changes.removed)throw error;
      return now;
    });
    workspace.projectSaved(saved);return saved;};
  const projectPage=conversationView==='new'&&projectPageId&&projectPageId===currentProjectId?projects.find(row=>row.id===projectPageId&&!row.removed):undefined;
  const homeBar=useHomeBar();
  const onHome=inConversation&&conversationView==='new'&&!projectPage,inChat=inConversation&&!onHome;
  useEffect(()=>keepCompanion(currentUser.companion),[currentUser.companion]);
  // 有主页的人还没选过伙伴，在主页上介绍；只能提报成果的人没有主页，直接打开成果共享时介绍。从通知点进来的不拦
  const welcome=currentUser.is_ai||workspace.denied||settingsOpen?null:enabledModules.chat?onHome&&!asking&&!unsent&&currentUser.companion===null?'home' as const:null:currentUser.welcomed===false&&activeWorkbenchId==='airesults'&&!airesultsTarget&&workbenchPages.airesults==='overview'?'award' as const:null;
  // 只能提报成果的人，还在读他能用哪些应用，或读到了正要打开成果共享
  const landing=moduleRegistryState==='ready'&&!currentUser.is_ai&&!enabledModules.chat&&enabledModules.workbench&&currentUser.welcomed===false&&!airesultsTarget&&openedWorkbenchId===null&&(workbenchRegistryState==='loading'||workbenchRegistryState==='ready'&&visibleWorkbenchStatuses.filter(item=>item.mode==='active').map(item=>item.id).join()==='airesults');
  // 要看引导的人，加载画面留到引导页盖上来，不先露出后面的页面
  useEffect(()=>{if(moduleRegistryState!=='loading'&&!welcome&&!landing)finishBoot();},[moduleRegistryState,welcome,landing]);
  // 引导页开着的时候不在后面加载，免得它的动画卡一下
  const guiding=Boolean(welcome);useEffect(()=>{if(guiding)return;const timer=setTimeout(()=>void TaskBoardScreen.preload(),2000);return()=>clearTimeout(timer);},[guiding]);
  const composerPlace=phone?'phone':onHome?'home':inChat?'talk':answer==='side'?'side':'page';
  const pageRank=inConversation?0:composerPage==='team'?1:composerPage==='task'?2:findPage?(section==='workbench'?5:skillsOpen?4:3):6;
  const pageComposer=composerPage&&<PageComposer key={composerPage} page={composerPage} user={currentUser} projects={projects} works={enabledModules.tasks&&workspace.tasksAvailable} away={answer==='card'} asked={answer===null||answer==='closed'?askedOn(composerPage,chats):[]} unread={unreadChats} onContinue={continueChat}
    onAsk={afterLeave(askHere)} onStarted={()=>void workspace.reload().catch(()=>{})} onMore={afterLeave(createTask)} onLost={workspace.handleTaskLost}/>;
  // 手机上聊天正文占满一屏，底部导航只在主页和各栏目首页出现
  const phoneNav=navItems.length>1&&!mobileOpen&&!workspace.denied&&!inChat;
  const libraryNav={view:libraryView,knowledge:enabledModules.knowledge,files:enabledModules.library,query:libraryQueries[libraryView],setQuery:(query:string)=>setLibraryQueries(previous=>({...previous,[libraryView]:query})),go:(view:LibraryView)=>void openLibrary(view)};
  return (
    <ModuleAccess.Provider value={enabledModules}><LibraryNav.Provider value={libraryNav}><div className={"app-shell"+(phoneNav ? " has-phone-nav" : "")+(answer==='side' ? " has-side-chat" : "")}>
      <div style={{display:"contents"}} ><Sidebar
        currentUser={currentUser}
        items={navItems}
        selectedConversationId={inConversation && conversationView === "existing" ? selectedConversation?.origin_conversation_id ?? selectedConversationId : null}
        selectedInProject={Boolean(selectedConversation?.project_id)&&projectSelectionId===selectedConversationId}
        currentProjectId={conversationView==='existing'&&projectSelectionId===selectedConversationId?conversationProjectId:currentProjectId}
        projects={projects.filter(project=>!project.removed)}
        conversations={conversations}
        dataState={workbenchDataState}
        enabledModules={enabledModules}
        teamProjects={teamProjects} teamReady={team!==null||!teamOpen&&workbenchRegistryState==='ready'} onTeamProjectOpen={id=>void afterLeave(()=>enabledModules.chat?openTeamPlace(id,true):openWork({page:'projects',project:id}))()} teamCreate={teamOpen} flies={flies}
        environment={runtimeEnvironment}
        onConversationOpen={afterLeave((id,fromProject)=>openConversation(id,undefined,fromProject))}
        onConversationUpdate={changeConversation} onConversationDelete={removeConversation} onProjectChange={changeProject}
        onProjectCreate={(mine,at,chat)=>setNewProject({mine,at,chat})}
        onProjectOpen={afterLeave((id:string)=>newConversation(id))}
        onProjectNewConversation={afterLeave((id:string)=>newConversation(id,false))} onTeamChat={afterLeave((id:string)=>openTeamPlace(id,false))}
        onTeamLook={lookTeam} picks={projectPicks}
        onDataRetry={()=>void workspace.reload().catch(()=>{})}
        onSearchOpen={openSearch} onSearchLeave={leaveSearch} searchOpen={search!==null} searchPeek={search==='peek'}
        unreadChats={unreadChats} feedbackUnread={feedbackNews}
        onFeedbackOpen={() => { setProfileOpen(false); setMobileOpen(false); openFeedback(); }}
        profileOpen={profileOpen}
        onProfileChange={setProfileOpen}
        mobileOpen={mobileOpen}
        onMobileClose={closeNavigation}
        onOpenSettings={() => { setProfileOpen(false); setMobileOpen(false); setSettingsOpen('general'); }}
        onOpenArchived={() => { setProfileOpen(false); setMobileOpen(false); setSettingsOpen('conversations'); }}
        onOpenProfile={() => { setProfileOpen(false); setMobileOpen(false); setSettingsOpen('account'); }}
      /></div>
      <div style={{display:"contents"}} inert={mobileOpen}>
      {(moduleRegistryState === "loading" || moduleRegistryState === "error" && !moduleStatuses.length) && <main className="app-main">{moduleRegistryState === "loading" ? <WorkbenchLoading title="正在读取"/> : <NotRead onRetry={() => window.location.reload()}/>}</main>}
      {(moduleRegistryState === "error" && moduleStatuses.length > 0 || workbenchRegistryState === "error" && visibleWorkbenchStatuses.length > 0) && <PageState error className="app-registry-status" onRetry={() => setRegistryRetry(value => value + 1)}>{!inConversation&&<Perch mood="off"/>}<span>网络不太稳<span>，先用刚才读到的内容</span></span></PageState>}
      {(moduleRegistryState === "ready" || moduleRegistryState === "error" && moduleStatuses.length > 0) && !MODULE_IDS.some(id => enabledModules[id]) && <main className="app-main"><div className="not-read"><Blank icon={<Lock size={24}/>} title="还没有开通功能">找管理员开通后就能用</Blank></div></main>}
      {(inConversation||answerAllowed&&answer!==null) && enabledModules.chat && !workspace.denied && <div className={inConversation?undefined:`page-answer is-${answer}`} style={inConversation?{display:'contents'}:undefined} inert={!inConversation&&answer==='closed'}><ConversationScreen {...screenChrome} projectPage={projectPage&&{project:projectPage,owner:currentUser.id,chats,tasks,onChat:id=>openConversation(id,undefined,true),onTask:afterLeave((task:TaskItem)=>openAi(task.id)),onLibrary:enabledModules.library?id=>{openLibraryFolder(id);void openLibrary('original');}:undefined,onChange:async(project,changes)=>{const saved=await changeProject(project,changes);if(saved.removed)newConversation();return saved;},onUse:files=>setLibraryFiles(files),onLost:workspace.handleLost,onAsk:(text,files=[])=>{if(files.length)setLibraryFiles(files);setAsking({text,files,selection:undefined});},teamwork:projectPage.team_id&&teamOpen?{team,myAvatar:currentUser.avatar_id,onLook:lookTeam,onBoard:id=>void afterLeave(()=>openWork({page:'projects',project:id}))()}:undefined}} onNewChat={afterLeave(()=>newConversation())} onOpenConversation={afterLeave((id:string,draft?:string)=>{if(draft)priorQuestions.set(id,{draft});openConversation(id);})} grantKey={permissions} admin={currentUser.is_system_admin}
        inspector={inConversation?{
          scopes:[...visibleWorkbenchStatuses.filter(row=>enabledModules.workbench&&row.mode==='active').map(row=>row.id),
            ...mcpScopes.filter(scope=>enabledModules.mcp&&currentUser.scope_levels[scope])],
        }:undefined}
        pinned={selectedConversation?.pinned} onConversation={selectedConversation?changes=>changeConversation(selectedConversation,changes):undefined} onNewProject={()=>setNewProject({mine:true,chat:selectedConversation?.id})}
        onOpenSource={async scope=>{if(!await confirmWorkbenchLeave())return;showSection('workbench');setSelectedWorkbenchId(scope);setOpenedWorkbenchId(scope);}}
        savedDraft={selectedConversationId?priorQuestions.get(selectedConversationId):undefined}
        pageAnswer={answerAllowed&&answer?{view:answer,page:activeWorkbenchId?workbenchLabels[activeWorkbenchId]:place==='tasks'?'AI工作':place==='workbench'?'应用':skillsOpen?'插件':'资料库',context:pageContext||undefined,close:closeAnswer,open:openAnswer,expand:()=>{visiting.current=false;setSection('chat');setAnswer('full');},back:leaveFull}:undefined}
        onPlugins={navItems.find(item=>item.id==='plugins')?.go} creationSkill={creationSkill} onCreationConsumed={()=>setCreationSkill(null)} starter={starter} onStarterConsumed={starterUsed}
        libraryFiles={libraryFiles} onLibraryFilesConsumed={consumeLibraryFiles} quoteFrom={knowledgeQuote} onQuoteConsumed={knowledgeQuoted}
        onNotice={onNotice} onJust={just=>just.chat?openConversation(just.chat):void afterLeave(()=>openWork({page:'arrange',pulse:just.task}))()} asking={asking} onAsked={()=>setAsking(null)} onUnsent={setUnsent} user={currentUser} away={serviceConnection.state==='offline'} arranges={teamOpen} onArrangeMore={createTask} ownerId={currentUser.id} view={conversationView} conversationId={selectedConversationId} conversationTitle={conversationTitle} mode={conversationMode}
        onEntryMode={setConversationMode}
        projects={projects} picks={projectPicks} projectId={conversationProjectId} task={conversationTask} tasks={conversationTasks} tasksEnabled={enabledModules.tasks&&workspace.tasksAvailable}
        onTaskChange={afterLeave(id=>{workspace.discardDraft();setSelectedTaskId(id);})}
        workspace={workspace} onProjectChange={async id=>{if(conversationView!=='new')return;if(!await confirmWorkbenchLeave())return;workspace.discardDraft();setCurrentProjectId(id);}}
        onAccessLost={()=>{workspace.handleLost({status:401});}} /></div>}
      {place==='chat'&&!workspace.denied&&(skillsOpen?(enabledModules.skills||enabledModules.mcp)&&<div hidden={answer==='full'} className="page-slot"><Skills {...screenChrome} grantKey={permissions} admin={currentUser.is_system_admin} owner={currentUser.id} projects={projects} onBack={afterLeave(()=>newConversation())} onCreate={enabledModules.tasks&&workspace.tasksAvailable?(skill,text)=>{newConversation(skill.project_id,false);setCreationSkill(skill);if(text)setStarter(text);}:undefined} onAsk={enabledModules.chat?text=>void afterLeave(()=>{newConversation();setStarter(text);})():undefined}/></div>
        :fileLibraryOpen&&enabledModules.library&&<div hidden={answer==='full'} className="page-slot"><FileLibrary key={currentUser.id} {...screenChrome} projects={projects} owner={currentUser.id} upload={libraryUpload} onAccessLost={workspace.handleLost} onUse={async files=>{if(!await confirmWorkbenchLeave())return;newConversation();setLibraryFiles(files);}}
          onContinue={enabledModules.chat?afterLeave((id:string)=>openConversation(id)):undefined} onTask={enabledModules.tasks&&workspace.tasksAvailable?afterLeave(openAi):undefined} onAsk={enabledModules.chat?text=>setFound(text):undefined}/></div>)}
      {place === "knowledge" && enabledModules.knowledge && <div hidden={answer==='full'} className="page-slot"><KnowledgeScreen key={currentUser.id} {...screenChrome} owner={currentUser.id} openId={knowledgeId} onOpened={knowledgeOpened} onAccessLost={workspace.handleLost}
        onUse={enabledModules.chat?afterLeave((text:string)=>{newConversation();setKnowledgeQuote(text);}):undefined} onChat={enabledModules.chat?afterLeave((id:string)=>openConversation(id)):undefined} onAsk={enabledModules.chat?text=>setFound(text):undefined}/></div>}
      {/* 引导走完、点了进入才打开成果共享 */}{inWorkbench && enabledModules.workbench && welcome!=='award' && <div hidden={answer==='full'} className="page-slot"><WorkbenchScreen {...screenChrome} find={{chats:enabledModules.chat?chats:[],files:enabledModules.library,pick:pickFound}} pageNews={pageNews} todoSwitch={todoSwitch} currentUser={currentUser} statuses={visibleWorkbenchStatuses} dataState={workbenchViewState} selectedId={selectedWorkbenchId} onSelectedIdChange={afterLeave(id=>{setSelectedWorkbenchId(id);setOpenedWorkbenchId(null);})} openedWorkbenchId={openedWorkbenchId} onOpenedWorkbenchIdChange={afterLeave(setOpenedWorkbenchId)} workbenchPages={workbenchPages} onWorkbenchPageChange={(id,page)=>{if(id==='airesults'&&page===workbenchPages.airesults)askNews();else void changeWorkbenchPage(setWorkbenchPage)(id,page);}} airesultsLanding={airesultsLanding} onEnterWorkbench={enterWorkbench} /></div>}
      {place==='tasks' && enabledModules.tasks && !workspace.denied && <div hidden={answer==='full'} className="page-slot"><TaskBoardScreen {...screenChrome} todoSwitch={todoSwitch} work={{owner:currentUser.id,tasks,projects,conversations,state:workspace.taskState,chat:enabledModules.chat,library:enabledModules.library,
        target:aiTarget,onReached:()=>setAiTarget(null),onReload:workspace.reload,onSaved:workspace.taskSaved,onSource:task=>void afterLeave(()=>openSource(task))(),onLost:workspace.handleTaskLost}}/></div>}
      {workspace.denied && <PageState error>登录过期了，正在退出</PageState>}
      </div>
      {newProject&&enabledModules.chat&&!workspace.denied&&<ProjectNew mine={newProject.mine} team={teamOpen} projects={projects} anchor={()=>newProject.at?.isConnected?newProject.at:document.querySelector('.thread-title, .composer .project-pill, .composer')} onClose={()=>setNewProject(null)}
        teamNames={teamProjects.map(row=>row.title)} onTeam={async title=>{
          // 后台要求有结束日期，先排一个月
          const today=beijingDay(new Date()),end=new Date(Date.parse(today)+30*86400000).toISOString().slice(0,10);
          await saveWorkManagementProject({name:title,ownerUserId:currentUser.id,start:today,end,ended:false});window.dispatchEvent(new Event(WORK_SAVED));void afterLeave(()=>openWork({page:'projects'}))();
        }} onMine={async({title,...look})=>{
          const same=JSON.stringify([title,look]);if(projectTry.current?.same!==same)projectTry.current={same,key:createClientId()};
          const made=await createProject(title,projectTry.current.key,currentUser.id,look);projectTry.current=null;workspace.projectSaved(made);
          const chat=newProject.chat&&chats.find(row=>row.id===newProject.chat);
          if(chat)await changeConversation(chat,{project_id:made.id});else void afterLeave(()=>newConversation(made.id))();
        }}/>}
      <ComposerMove place={composerPlace} rank={pageRank}/>
      {!workspace.denied&&(phone||!onHome||!homeBar)&&<div className="page-dock" data-at={phone||inChat||onHome?'top':(findPage||composerPage)&&answer!=='side'?'foot':'end'} inert={mobileOpen}>{!phone&&answer!=='side'&&(findPage?findDock:pageComposer)}<Bell key={currentUser.id} place={phone||inChat||onHome?'bar':'dock'} onGo={onNotice}/></div>}
      {phone&&(composerPage||findPage)&&<div className="page-dock" data-at="foot" inert={mobileOpen}>{findPage?findDock:pageComposer}</div>}
      {phoneNav&&<PhoneNav items={navItems}/>}
      {search&&<Suspense fallback={null}><SearchPanel peek={search==='peek'} owner={currentUser.id} chats={enabledModules.chat?chats:[]} unread={unreadChats} projects={enabledModules.chat?projects:[]} team={team} tasks={enabledModules.tasks?tasks:[]}
        knowledge={enabledModules.knowledge} apps={visibleWorkbenchStatuses.flatMap(status=>{const row=workbenches.find(item=>item.id===status.id);return row&&status.mode!=='off'?[{id:row.id,title:row.title}]:[];})} files={enabledModules.library} skills={enabledModules.skills&&enabledModules.chat} people={(team?.people??[]).filter(row=>row.id!==currentUser.id)}
        onPin={()=>openSearch(false)} onClose={()=>setSearch(null)} onPick={pickFound}/></Suspense>}
      {welcome&&<Suspense fallback={null}><Welcome user={currentUser} home={welcome==='home'} onDone={onUserChanged} uses={{tasks:enabledModules.tasks,team:teamOpen,library:enabledModules.library||enabledModules.knowledge,plugins:enabledModules.skills,wecom:enabledModules.mcp,apps:enabledModules.workbench&&visibleWorkbenchStatuses.some(item=>item.mode!=='off'),awards:visibleWorkbenchStatuses.some(item=>item.id==='airesults'&&item.mode==='active')}}/></Suspense>}
      {settingsOpen && <SettingsDialog initialTab={settingsOpen} aboutDay={aboutDay} conversationManagement={enabledModules.chat&&!workspace.denied?{conversations:chats,projects,state:workbenchDataState,onUpdate:changeConversation,onDelete:removeConversation,onRetry:workspace.reload,onAccessLost:workspace.handleLost}:undefined} currentUser={currentUser} onUserChanged={onUserChanged} serviceConnection={serviceConnection} moduleStatuses={moduleStatuses} moduleRegistryState={moduleRegistryState} workbenchStatuses={workbenchStatuses} workbenchRegistryState={workbenchRegistryState} uiFontSize={uiFontSize} onUiFontSizeChange={setUiFontSize} onClose={() => setSettingsOpen(null)} onPasswordChanged={onPasswordChanged} beforePasswordChange={confirmWorkbenchLeave} onLogout={afterLeave(onLogout)} />}
      {feedbackOpen && <Suspense fallback={null}><FeedbackDialog key={feedbackAccess.revision} chatEnabled={enabledModules.chat} draft={feedbackDraft} onDraftChange={setFeedbackDraft} currentUser={currentUser} context={activeWorkbenchId ? pageContext : section==="chat" ? selectedConversation?"聊天":"主页" : sectionNavigation.find(item=>item.id===section)?.label??"工作台"} version={serviceConnection.state === "online" ? serviceConnection.health.api_version : "未知"} onClose={closeFeedback} onUnreadChanged={refreshUnread} /></Suspense>}
    </div></LibraryNav.Provider></ModuleAccess.Provider>
  );
}

function WelcomeMissing() {
  useEffect(finishBoot, []);
  return null;
}

function FinalScreen({ period }: { period: string }) {
  useEffect(finishBoot, []);
  return <FinalEntry period={period} />;
}

function ReplyScreen({ id }: { id: string }) {
  useEffect(finishBoot, []);
  return <ReplyEntry id={id} />;
}

function App(props:AppProps) { if (checkId !== null) return <ReplyScreen key={props.currentUser.id} id={checkId}/>; return finalPeriod === null ? <AppShell key={props.currentUser.id} {...props}/> : <FinalScreen key={props.currentUser.id} period={finalPeriod}/>; }

export default App;
