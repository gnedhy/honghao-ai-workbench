import {taskReminder} from './tasks/taskFilters';
import {lessMotion} from './motion';
import {useStaticJson} from './useStaticJson';
import {ModuleAccess,lockedModules,mcpScopes,moduleAccess,workbenchAllowed} from './moduleAccess';
import {pollVisible} from './pollVisible';
import {useMeasuredContent} from './components/Interaction';
import "./components/FeedbackDialog.css";
import "./chat/AnswerFeedback.css";
import "./chat/WorkbenchChat.css";
import { confirmWorkbenchLeave } from "./components/interactionNavigation";
import { FolderClosed, FolderKanban, LibraryBig, MessageCircle, PanelsTopLeft, ShieldCheck, Search, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { fetchCurrentUser, fetchServiceHealth, type ServiceConnection, type ServiceHealth, type ConversationUpdate } from "./api";
import { ContextSidebar } from "./components/ContextSidebar";
import { openModal, useBackPages, useBackStep, type Page } from "./components/backStep";
import { onDemand } from "./components/onDemand";
import { airesultsGo, airesultsLanding, airesultsQuery, airesultsTarget, entryWorkbench, readEntryEarly, readOnce, workEntry } from "./entry";
import { SettingsDialog, type UiFontSize } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import {retry} from "./chat/retry";
import {toast} from "./components/Toaster";
import {newsText} from "./components/newsText";
import {askNews,pageNewsOf,useNews,useShownNews,useNewsPolling} from "./workbenchNews";
import { ProfileDialog } from "./components/ProfileDialog";
import { knowledgeItems } from "./data";
import {searchRecords,type SearchRecord} from './chat/searchRecords';
import type {FileVersion} from './chat/WorkspaceFiles';
import {ConversationScreen,type ReplyDraft} from './screens/ConversationScreen';
import WorkbenchChatLauncher,{useAssistantWindow,type AssistantView} from './chat/WorkbenchChat';
import { TopBar } from "./components/TopBar";
import { WorkbenchScreen } from "./screens/WorkbenchScreen";
import type { Conversation, ConversationMessage, ConversationView, CurrentUser, ModuleId, ModuleStatus, ModuleVisibility, AiresultsPage, Project, Section, TaskItem, WorkbenchId, WorkbenchPageChange, WorkbenchPages, WorkbenchStatus } from "./types";
import {firstWorkbenchPages,sectionNavigation,workbenches,workbenchContext} from "./workbenchRegistry";
import {useChatWorkspace} from "./chat/useChatWorkspace";
import {ProjectDrawer} from "./chat/ProjectDrawer";
import {useKeyboardInset} from "./components/sheet";
import {useAppFeedback} from "./appFeedback";
import {taskTitle} from "./taskPresentation";
import { finishBoot } from "./components/BootScreen";
import { EmptyState, PageState, WorkbenchLoading } from "./components/WorkbenchLayout";
import {LibraryNav,type LibraryView} from "./components/LibraryTabs";


type AppProps = {
  initialHealth: ServiceHealth | null;
  currentUser: CurrentUser;
  onLogout: () => Promise<void>;
  onUserChanged: (user: CurrentUser) => void;
  onPasswordChanged: (message: string) => void;
  onSessionInvalid?: () => void;
};

type SearchScope = "全部" | "会话" | "项目" | "知识" | "工作台" | "任务" | "文件";
type SearchResultKind = "conversation" | "project" | "knowledge" | "workbench" | "task" | "file";
type GlobalSearchResult = {
  id: string;
  sourceId: string;
  kind: SearchResultKind;
  scope: Exclude<SearchScope, "全部">;
  title: string;
  meta: string;
  keywords?: string;
  file?:FileVersion;
};

function afterLeave<Args extends unknown[]>(action:(...args:Args)=>void|Promise<void>) {
  return async (...args:Args)=>{if(await confirmWorkbenchLeave())await action(...args);};
}

/** 左滑返回时要回到的一页：key 判断是不是换了页，其余是回去时要恢复的内容。 */
type BackPage=Page&{section:Section;skills:boolean;library:LibraryView|null;workbench:WorkbenchId|null;pages:WorkbenchPages;conversation:string|null;task:string|null;fromProject:boolean;project:string|null;mode:'聊天'|'工作'};
const PHONE_PANEL='(max-width: 1179px)'; // 右侧面板盖在内容上的宽度，与 styles.css 一致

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
const FeedbackDialog = lazy(() => retry(() => import("./components/FeedbackDialog")).then(module => ({default: module.FeedbackDialog}), () => ({default: FeedbackMissing as unknown as typeof import("./components/FeedbackDialog")["FeedbackDialog"]})));
function FeedbackMissing({onClose}: {onClose: () => void}) { useEffect(() => { toast("意见反馈没有打开，请刷新页面后重试。", {tone: "error"}); onClose(); }, [onClose]); return null; }
// 任务面板不占首屏体积：登录后空闲时先下载好，点进去不用等；下载不到时在原位说明
const loadTaskBoard = () => retry(() => import("./screens/TaskBoardScreen"));
const TaskBoardScreen = onDemand(() => loadTaskBoard().then(module => module.TaskBoardScreen, () => TaskBoardMissing as unknown as typeof import("./screens/TaskBoardScreen")["TaskBoardScreen"]), <main className="app-main"><WorkbenchLoading title="正在打开任务面板" /></main>);
function TaskBoardMissing() { return <main className="app-main"><PageState error>任务面板没有加载成功，请刷新页面后重试。</PageState></main>; }
// 打开知识库才下载，给首屏让出体积
const KnowledgeScreen = onDemand(() => retry(() => import("./screens/KnowledgeScreen")).then(module => module.KnowledgeScreen, () => KnowledgeMissing as unknown as typeof import("./screens/KnowledgeScreen")["KnowledgeScreen"]), <main className="app-main"><WorkbenchLoading title="正在打开知识库" /></main>);
function KnowledgeMissing() { return <main className="app-main"><PageState error>知识库没有加载成功，请刷新页面后重试。</PageState></main>; }
const ReplyEntry = onDemand(() => import("./workbenches/airesultsReply").then(module => module.default), <WorkbenchLoading title="正在打开" />);
const FinalEntry = onDemand(() => import("./workbenches/airesultsFinal").then(module => module.default), <WorkbenchLoading title="正在打开终审结果" />);
// 知道要去哪一页，就先下载那一页；工作台的在 WorkbenchModuleSlot 里先下载
if (entryWorkbench) readEntryEarly(); else if (checkId !== null) void ReplyEntry.preload(); else if (finalPeriod !== null) void FinalEntry.preload();

function AppShell({ initialHealth, currentUser, onLogout, onUserChanged, onPasswordChanged, onSessionInvalid }: AppProps) {
  const sessionCallbacks=useRef({onUserChanged,onSessionInvalid});
  useEffect(()=>{const timer=setTimeout(()=>void TaskBoardScreen.preload(),2000);return()=>clearTimeout(timer);},[]);
  sessionCallbacks.current={onUserChanged,onSessionInvalid};
  const [moduleStatuses, setModuleStatuses] = useState<ModuleStatus[]>([]);
  const [unauthorizedModules, setUnauthorizedModules] = useState<ModuleId[]>([]);
  const [moduleRegistryState, setModuleRegistryState] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => { if (moduleRegistryState !== "loading") finishBoot(); }, [moduleRegistryState]);
  const [registryRetry, setRegistryRetry] = useState(0);
  const enabledModules = useMemo(() => moduleAccess(currentUser,moduleStatuses), [moduleStatuses,currentUser]);
  const [feedbackAccess,setFeedbackAccess]=useState({chat:enabledModules.chat,revision:0});
  if(feedbackAccess.chat!==enabledModules.chat){
    // Revoke in-flight answer reads immediately; gaining access preserves ordinary feedback.
    setFeedbackAccess({chat:enabledModules.chat,revision:feedbackAccess.revision+Number(!enabledModules.chat)});
  }
  const {view:assistant,move:setAssistant,host:assistantHost,launcher:assistantLauncher}=useAssistantWindow();
  const resumeAssistant=useRef<AssistantView>('floating');
  const [selectedSection, setSection] = useState<Section | null>(entryWorkbench ? "workbench" : null);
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
  const [replyDraft,setReplyDraft]=useState<ReplyDraft|null>(null);
  const previousReply=useRef<ReplyDraft|null>(null);
  const [libraryFiles,setLibraryFiles]=useState<FileVersion[]|null>(null);
  const consumeLibraryFiles=useCallback(()=>setLibraryFiles(null),[]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [personalProfileOpen, setPersonalProfileOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  // 侧栏搜索按钮 ↔ 悬浮搜索框：用 View Transition 把按钮原地放大成搜索窗，关闭时缩回成图标。
  // 不支持、减少动态效果或手机侧栏（小框随侧栏滑走）时直接切换，搜索窗自带淡入淡出。
  const searchOpenRef = useRef(false);
  searchOpenRef.current = globalSearchOpen;
  const mobileOpenRef = useRef(false);
  const setSearchOpen = useCallback((open: boolean) => {
    const apply = () => flushSync(() => { if (open) { setProfileOpen(false); setMobileOpen(false); } setGlobalSearchOpen(open); });
    const pill = document.querySelector<HTMLElement>(".sidebar-search");
    if (searchOpenRef.current === open || !document.startViewTransition || mobileOpenRef.current || !pill?.offsetParent || lessMotion()) { apply(); return; }
    const root = document.documentElement;
    const classes = ["search-morph", open ? "search-morph--open" : "search-morph--close"];
    root.classList.add(...classes);
    // 关闭分两段：搜索框先缩回成展开的「图标＋搜索」按钮，停一拍后按钮再收成图标
    if (!open) pill.classList.add("is-returning");
    document.startViewTransition(apply).finished.finally(() => {
      root.classList.remove(...classes);
      if (!open) window.setTimeout(() => pill.classList.remove("is-returning"), 120);
    });
  }, []);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [contextLayoutOpen, setContextLayoutOpen] = useState(false);
  const [contextClosing, setContextClosing] = useState(false);
  const contextCloseTimer = useRef<number | null>(null);
  const selectedConversationIdRef = useRef<string | null>(null);
  const conversationViewRef = useRef<ConversationView>("new");
  const [settingsOpen, setSettingsOpen] = useState<'general'|'conversations'|null>(null);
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
  const [knowledgeScope, setKnowledgeScope] = useState<"个人" | "公共">("个人");
  const knowledgeCopy = useStaticJson<typeof import("./components/knowledgeSidebar.json")>(section === "knowledge" ? new URL("./components/knowledgeSidebar.json?no-inline",import.meta.url).href : null);
  const [selectedKnowledgeTitle, setSelectedKnowledgeTitle] = useState(knowledgeItems[0].title);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedTaskRunId, setSelectedTaskRunId] = useState<string | null>(null);
  const [workTab,setWorkTab]=useState<'会话状态'|'项目详情'>('会话状态');
  const [workContent,setWorkContent]=useState<HTMLDivElement|null>(null);
  const [taskDetailsContainer, setTaskDetailsContainer] = useState<HTMLDivElement | null>(null);
  const [projectDialog, setProjectDialog] = useState<string | {associateWith:string} | null | undefined>(undefined);
  const [bootHealth] = useState(initialHealth); // 只认打开主界面那一刻的结果，之后变化不打断自己的检查
  const [serviceConnection, setServiceConnection] = useState<ServiceConnection>(bootHealth ? { state: "online", health: bootHealth } : { state: "checking" });
  const permissions = JSON.stringify([currentUser.is_system_admin, currentUser.ai_enabled, currentUser.scope_levels,currentUser.disabled_workbenches]);
  const questionScope = JSON.stringify([currentUser.id, permissions, enabledModules.chat, enabledModules.tasks]);
  const [history, setHistory] = useState(() => ({scope: questionScope, questions: new Map<string, {label: string; draft: string}>()}));
  if (history.scope !== questionScope) setHistory({scope: questionScope, questions: new Map()});
  const priorQuestions = history.questions;
  const started=useRef<string|null>(null); // 刚由新聊天变成的会话，和原来算同一页
  const workspace = useChatWorkspace(currentUser.id,permissions+JSON.stringify(enabledModules),enabledModules.chat,enabledModules.tasks,serviceConnection.state==='online',conversationView,selectedConversationId,value=>{
    if(value.conversation)setReplyDraft(null);
    if(value.conversation && conversationViewRef.current==='new' && selectedConversationIdRef.current===null){
      started.current=value.conversation.id;
      setSelectedConversationId(value.conversation.id);
      setProjectSelectionId(value.conversation.project_id ? value.conversation.id : null);
      setConversationView('existing');
    }
    if(value.task)setSelectedTaskId(value.task.id);
  },()=>onSessionInvalid?.());
  const {projects,conversations,tasks,messages,messagesState,projectAssociation,state:workbenchDataState}=workspace;
  useEffect(()=>{if(!enabledModules.chat){setProjectDialog(undefined);setSelectedConversationId(null);setConversationView('new');setCurrentProjectId(null);}if(!enabledModules.tasks)setSelectedTaskId(null);},[enabledModules.chat,enabledModules.tasks]);
  useEffect(() => {
    if(!enabledModules.tasks||!enabledModules.chat||(replyDraft&&replyDraft.access!==permissions)){setReplyDraft(null);previousReply.current=null;}
    if(previousReply.current?.access!==permissions)previousReply.current=null;
    if (!enabledModules.library) {setFileLibraryOpen(false);setLibraryFiles(null);}
    if (!enabledModules.skills) setCreationSkill(null);
    if (!enabledModules.skills && !enabledModules.mcp) setSkillsOpen(false);
  }, [enabledModules.library,enabledModules.skills,enabledModules.mcp,enabledModules.tasks,enabledModules.chat,permissions,replyDraft]);
  useEffect(()=>{
    if(replyDraft&&workspace.state==='ready'&&!conversations.some(row=>row.id===replyDraft.conversation))setReplyDraft(null);
  },[replyDraft,workspace.state,conversations]);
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

  const activeWorkbenchId = (section === "workbench" || assistant==='session') && enabledModules.workbench && openedWorkbenchId === selectedWorkbenchId && workbenchViewState === "ready" && visibleWorkbenchStatuses.some(item => item.id === openedWorkbenchId && item.mode === "active") ? openedWorkbenchId : null;

  const assistantAllowed=Boolean(activeWorkbenchId&&enabledModules.chat&&!workspace.denied);
  const assistantContext=activeWorkbenchId?workbenchContext(activeWorkbenchId,workbenchPages):'';
  useEffect(()=>{if(!assistantAllowed&&assistant!==null)setAssistant(null);},[assistantAllowed,assistant,setAssistant]);
  const closeAssistant=()=>{resumeAssistant.current=assistant==='full'?'full':assistant==='modal'||conversationView==='existing'?'modal':'floating';setAssistant('closed');requestAnimationFrame(()=>assistantLauncher.current?.focus({preventScroll:true}));};
  const openAssistant=async()=>{
    if(!assistantAllowed)return;
    if(!assistant){if(!await confirmWorkbenchLeave())return;setReplyDraft(null);workspace.discardDraft();setSelectedConversationId(null);setConversationView('new');setSelectedTaskId(null);setCurrentProjectId(null);setConversationMode('聊天');}
    setMobileOpen(false);void closeContext();setAssistant(assistant==='closed'?(conversationView==='existing'&&resumeAssistant.current==='floating'?'modal':resumeAssistant.current):'floating');
  };
  const startAssistant=(draft:string)=>{
    if(selectedConversationId)priorQuestions.set(selectedConversationId,{label:assistantContext,draft});
    workspace.discardDraft();setSelectedConversationId(null);setConversationView('new');setSelectedTaskId(null);
    setReplyDraft(null);setCurrentProjectId(null);setConversationMode('聊天');setSection('workbench');setAssistant('floating');void closeContext();
  };
  const selectedConversation = conversations.find((conversation) => conversation.id === selectedConversationId) ?? null;
  const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? (section==='tasks'&&tasks.length===1?tasks[0]:null);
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
        // 未授权列表只用于侧栏提示，读取失败不影响模块状态
        const [statuses,user,locked] = await Promise.all([readOnce("modules",controller.signal),fetchCurrentUser(controller.signal),readOnce("locked",controller.signal).catch(()=>null)]);
        if (!controller.signal.aborted) {
          sessionCallbacks.current.onUserChanged(user);
          setModuleStatuses(statuses);
          if (locked) setUnauthorizedModules(locked);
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

  const closeContext = useCallback(async () => {
    if (!contextOpen || contextCloseTimer.current !== null) return;
    if (section === 'tasks' && !await confirmWorkbenchLeave()) return;
    setContextLayoutOpen(false);
    const finish = () => {
      setContextOpen(false);
      setContextClosing(false);
      contextCloseTimer.current = null;
    };
    if (lessMotion()) finish();
    else {setContextClosing(true);contextCloseTimer.current = window.setTimeout(finish, 220);}
  }, [contextOpen, section]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || document.querySelector("dialog[open],:popover-open")) return;
      if (profileOpen) setProfileOpen(false);
      else if (mobileOpen) setMobileOpen(false);
      else void closeContext();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [closeContext,profileOpen,mobileOpen]);
  useEffect(() => { mobileOpenRef.current = mobileOpen; }, [mobileOpen]);
  useKeyboardInset();

  useEffect(() => () => {
    if (contextCloseTimer.current !== null) window.clearTimeout(contextCloseTimer.current);
  }, []);

  const closeNavigation = useCallback(()=>setMobileOpen(false),[]);
  const inConversation=section==='chat'&&!skillsOpen&&!fileLibraryOpen;
  // 只有会话、知识和任务面板有右侧内容；其他页面不显示切换按钮，也不显示面板。
  const contextSection=!skillsOpen&&!fileLibraryOpen&&(section==='chat'||section==='knowledge'||section==='tasks');
  const openNavigation = () => {
    if(!inConversation)void closeContext();
    setMobileOpen(true);
  };

  const openContext = () => {
    setMobileOpen(false);
    if (contextCloseTimer.current !== null) { window.clearTimeout(contextCloseTimer.current); contextCloseTimer.current = null; }
    setContextClosing(false);
    setContextLayoutOpen(true);
    setContextOpen(true);
  };
  const [contextFocus,setContextFocus]=useState(0);
  const toggleContext = () => { if (contextOpen) void closeContext(); else {openContext();setContextFocus(n=>n+1);} };

  const runtimeEnvironment = serviceConnection.state === "online" ? serviceConnection.health.environment : null;
  const reminder=enabledModules.tasks&&workspace.tasksAvailable?taskReminder(tasks,currentUser.id):null;
  // 右侧页面正显示着的数字，侧栏不再重复提醒；页面被助手盖住时照常提醒
  const shownNews=useShownNews(),pageNews=pageNewsOf(useNews(),section==='workbench'&&assistant!=='session'&&assistant!=='full'?shownNews:''),feedbackNews=feedbackOpen&&feedbackUnread?0:feedbackUnread;
  const newsCount=Object.values(pageNews).flatMap(pages=>Object.values(pages??{})).reduce((total,count)=>total+count,0);
  const screenChrome = {
    navNews: [reminder&&`任务面板 ${reminder.detail}`,newsText(newsCount),feedbackNews&&`意见反馈 ${feedbackNews} 条未读`].filter(Boolean).join('，')||undefined,
    contextOpen,
    onOpenNavigation: openNavigation,
    onToggleContext: toggleContext,
    moduleMode: moduleStatuses.find((module) => module.id === section)?.mode ?? "off" as const,
    environment: runtimeEnvironment,
  };

  const openConversation=(id:string,taskId?:string,fromProject=false)=>{showSection('chat',inConversation);setConversationView('existing');setSelectedConversationId(id);setProjectSelectionId(fromProject?id:null);setSelectedTaskId(taskId??null);setConversationMode(taskId||conversations.find(row=>row.id===id)?.mode==='work'?'工作':'聊天');};
  const newConversation=(projectId:string|null=null)=>{workspace.discardDraft();showSection('chat');setConversationView('new');setSelectedConversationId(null);setSelectedTaskId(null);setCurrentProjectId(projectId);setConversationMode('聊天');};
  const openTask=(task:TaskItem)=>openConversation(task.conversation_id,task.id);
  const changeConversation=async(row:Conversation,changes:ConversationUpdate)=>{
    if(changes.project_id!==undefined&&row.id===selectedConversationId){
      const saved=await projectAssociation.change(row,changes.project_id);
      if(saved&&changes.project_id===null)setProjectSelectionId(current=>current===row.id?null:current);
      return saved;
    }
    if(changes.archived&&(row.id===selectedConversationId||section==='tasks'&&contextOpen&&row.id===selectedTask?.conversation_id)&&!await confirmWorkbenchLeave())return false;
    const saved=await workspace.changeConversation(row,changes);
    if(changes.archived&&saved.archived&&saved.id===selectedConversationId)newConversation();
    return true;
  };
  const removeConversation=async(row:Conversation)=>{
    await workspace.removeConversation(row);
    if(row.id===selectedConversationId)newConversation();
    if(selectedTask?.conversation_id===row.id){setSelectedTaskId(null);void closeContext();}
    return true;
  };

  const showSection = (next: Section, keepInspector=false) => {
    setReplyDraft(null);
    setAssistant(null);
    setSection(next);
    setFileLibraryOpen(false);setSkillsOpen(false);
    setOpenedWorkbenchId(null);
    setProfileOpen(false);
    setMobileOpen(false);
    if(!keepInspector)void closeContext();
  };

  function changeWorkbenchPage<Args extends unknown[]>(change:(...args:Args)=>void) {
    return afterLeave((...args:Args)=>{setAssistant(null);change(...args);});
  }
  const openProject=afterLeave((id:string|null)=>{workspace.discardDraft();setProjectDialog(id);});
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
  // 左滑（浏览器后退）：先关侧栏、面板和工作台问答，再回上一页；弹窗在各自打开时登记
  useBackStep(mobileOpen,()=>setMobileOpen(false));
  useBackStep(mobileOpen&&profileOpen,()=>setProfileOpen(false));
  useBackStep(contextOpen&&contextSection&&!mobileOpen&&matchMedia(PHONE_PANEL).matches,()=>void closeContext());
  useBackStep(Boolean(assistant&&assistant!=='closed'),closeAssistant);
  useBackStep(assistant==='session',()=>{setSection('workbench');setAssistant('modal');});
  const inWorkbench=section==='workbench'||assistant==='session',libraryShown=section==='knowledge'?'knowledge':section==='chat'&&fileLibraryOpen?libraryView:null;
  const conversationShown=!inWorkbench&&section==='chat'&&!libraryShown&&!skillsOpen&&conversationView==='existing'?selectedConversationId:null;
  const workbenchShown=inWorkbench?activeWorkbenchId:null;
  useBackPages<BackPage>(currentUser.id,moduleRegistryState==='ready'&&(!inWorkbench||workbenchRegistryState!=='loading'),{
    key:[inWorkbench?'workbench':libraryShown?'library':section,!inWorkbench&&!libraryShown&&skillsOpen?'skills':'',workbenchShown&&workbenchShown+'/'+workbenchPages[workbenchShown],conversationShown].join('|'),
    section:inWorkbench?'workbench':section,skills:!inWorkbench&&skillsOpen,library:libraryShown,workbench:workbenchShown,pages:workbenchPages,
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
  const libraryNav={view:libraryView,knowledge:enabledModules.knowledge,files:enabledModules.library,query:libraryQueries[libraryView],setQuery:(query:string)=>setLibraryQueries(previous=>({...previous,[libraryView]:query})),go:(view:LibraryView)=>void openLibrary(view)};
  return (
    <ModuleAccess.Provider value={enabledModules}><LibraryNav.Provider value={libraryNav}><div className={contextLayoutOpen && !skillsOpen && !fileLibraryOpen ? "app-shell has-context" : "app-shell"}>
      <div style={{display:"contents"}} inert={assistant==='modal'}><Sidebar
        taskReminder={reminder}
        pageNews={pageNews}
        currentUser={currentUser}
        activeSection={section}
        skillsOpen={skillsOpen} onSkillsOpen={async()=>{if(section!=='chat'&&!await confirmWorkbenchLeave())return;showSection('chat');setSkillsOpen(true);}}
        fileLibraryOpen={fileLibraryOpen&&enabledModules.library}
        onLibraryOpen={()=>void openLibrary()}
        selectedConversationId={conversationView === "existing" ? selectedConversationId : null}
        selectedInProject={Boolean(selectedConversation?.project_id)&&projectSelectionId===selectedConversationId}
        currentProjectId={conversationView==='existing'&&projectSelectionId===selectedConversationId?conversationProjectId:currentProjectId}
        projects={projects.filter(project=>!project.removed)}
        conversations={conversations}
        dataState={workbenchDataState}
        projectSummaries={workspace.projectSummaries}
        enabledModules={enabledModules}
        lockedModules={moduleRegistryState === "ready" ? lockedModules(moduleStatuses, enabledModules, unauthorizedModules) : []}
        environment={runtimeEnvironment}
        openedWorkbenchId={section==='workbench'?activeWorkbenchId:null}
        workbenchPages={workbenchPages}
        onWorkbenchPageChange={(id,page)=>{if(id==='airesults'&&page===workbenchPages.airesults)askNews();else changeWorkbenchPage(setWorkbenchPage)(id,page);}}
        workbenchStatuses={visibleWorkbenchStatuses}
        onWorkbenchSwitch={enterWorkbench}
        onSectionChange={afterLeave(showSection)}
        onNewConversation={afterLeave(()=>newConversation())}
        onConversationOpen={afterLeave((id,fromProject)=>openConversation(id,undefined,fromProject))}
        onConversationUpdate={changeConversation}
        onProjectCreate={()=>openProject(null)}
        onProjectOpen={openProject}
        onProjectNewConversation={afterLeave(newConversation)}
        onDataRetry={()=>void workspace.reload().catch(()=>{})}
        onSearchOpen={() => setSearchOpen(true)}
        feedbackUnread={feedbackNews}
        onFeedbackOpen={() => { setProfileOpen(false); setMobileOpen(false); openFeedback(); }}
        profileOpen={profileOpen}
        onProfileChange={setProfileOpen}
        mobileOpen={mobileOpen}
        onMobileClose={closeNavigation}
        onOpenSettings={() => { setProfileOpen(false); setMobileOpen(false); setSettingsOpen('general'); }}
        onOpenArchived={() => { setProfileOpen(false); setMobileOpen(false); setSettingsOpen('conversations'); }}
        onOpenProfile={() => { setProfileOpen(false); setMobileOpen(false); setPersonalProfileOpen(true); }}
      /></div>
      <div style={{display:"contents"}} inert={mobileOpen}>
      {(moduleRegistryState === "loading" || moduleRegistryState === "error" && !moduleStatuses.length) && <main className="app-main">{moduleRegistryState === "loading" ? <WorkbenchLoading local title="正在读取模块状态"/> : <PageState error className="workspace-detail-empty"><strong>模块状态不可用</strong><p>请重新加载页面后重试。</p><button className="secondary-button" onClick={() => window.location.reload()}>重新加载页面</button></PageState>}</main>}
      {(moduleRegistryState === "error" && moduleStatuses.length > 0 || workbenchRegistryState === "error" && visibleWorkbenchStatuses.length > 0) && <PageState error className="app-registry-status" onRetry={() => setRegistryRetry(value => value + 1)}>状态刷新失败，当前保留上次确认的入口和未保存输入。</PageState>}
      {(moduleRegistryState === "ready" || moduleRegistryState === "error" && moduleStatuses.length > 0) && !MODULE_IDS.some(id => enabledModules[id]) && <main className="app-main"><EmptyState icon={ShieldCheck} className="workspace-detail-empty" title="暂无可用模块">请联系管理员确认访问范围。</EmptyState></main>}
      {(section === 'chat'||assistantAllowed&&assistant!==null) && enabledModules.chat && !workspace.denied && <div ref={assistantHost} onClick={event=>{if(assistant==='modal'&&event.target===event.currentTarget)closeAssistant();}} role={assistant==='modal'?'dialog':undefined} aria-modal={assistant==='modal'||undefined} aria-label={assistant==='modal'?'工作台问答':undefined} className={section==='workbench'?`workbench-chat-host is-${assistant}${assistant==='closed'?' is-'+resumeAssistant.current:''}`:undefined} style={section==='chat'?{display:'contents'}:undefined} inert={section==='workbench'&&assistant==='closed'}><ConversationScreen {...screenChrome} onNewChat={afterLeave(()=>newConversation())} onOpenConversation={afterLeave((id:string,draft?:string)=>{if(draft)priorQuestions.set(id,{label:'',draft});openConversation(id);})} contextOpen={contextLayoutOpen} grantKey={permissions} admin={currentUser.is_system_admin}
        replyDraft={replyDraft?.access===permissions&&conversationView==='new'&&conversationMode==='工作'&&enabledModules.tasks?replyDraft:null}
        inspector={inConversation?{
          tab:workTab, target:contextOpen?workContent:null,
          select:setWorkTab,
          scopes:[...visibleWorkbenchStatuses.filter(row=>enabledModules.workbench&&row.mode==='active').map(row=>row.id),
            ...mcpScopes.filter(scope=>enabledModules.mcp&&currentUser.scope_levels[scope])],
          onTask:afterLeave(openTask),onCreate:afterLeave(()=>{workspace.discardDraft();setProjectDialog(selectedConversation?{associateWith:selectedConversation.id}:null);})
        }:undefined}
        onDropReply={()=>{setReplyDraft(null);previousReply.current=null;}}
        onNewReplyWork={afterLeave(seed=>{
          const saved=previousReply.current;
          newConversation(conversationProjectId);setConversationMode('工作');
          setReplyDraft(saved?.answer===seed.answer&&saved.access===permissions?{...seed,value:saved.value}:seed);
          previousReply.current=null;
        })}
        onReturnToChat={async (value,otherChanges)=>{
          if(otherChanges&&!await confirmWorkbenchLeave())return;
          if(replyDraft){previousReply.current={...replyDraft,value};openConversation(replyDraft.conversation);}
        }}
        onOpenSource={async scope=>{if(!await confirmWorkbenchLeave())return;showSection('workbench');setSelectedWorkbenchId(scope);setOpenedWorkbenchId(scope);}}
        savedDraft={selectedConversationId?priorQuestions.get(selectedConversationId):undefined}
        workbenchChat={assistantAllowed&&assistant?{label:assistantContext,workbenchId:activeWorkbenchId??undefined,presentation:assistant,close:closeAssistant,maximize:()=>setAssistant('full'),
          restore:()=>{setSection('workbench');setAssistant('modal');void closeContext();},
          openSession:()=>{setSection('chat');setAssistant('session');},
          start:startAssistant,recent:conversations.filter(row=>!row.archived&&priorQuestions.get(row.id)?.label===assistantContext).reverse(),
          reopen:afterLeave(id=>{setSelectedConversationId(id);setConversationView('existing');setSelectedTaskId(null);setConversationMode(conversations.find(row=>row.id===id)?.mode==='work'?'工作':'聊天');setAssistant('modal');})
        }:undefined}
        skillsOpen={skillsOpen&&(enabledModules.skills||enabledModules.mcp)} creationSkill={creationSkill} onCreationConsumed={()=>setCreationSkill(null)} onCreateSkill={skill=>{newConversation();setConversationMode('工作');setCreationSkill(skill);}} fileLibraryOpen={fileLibraryOpen&&enabledModules.library}
        libraryFiles={libraryFiles} onLibraryFilesConsumed={consumeLibraryFiles}
        onLibraryNew={async(files,mode)=>{if(!await confirmWorkbenchLeave())return;newConversation();setConversationMode(mode);setLibraryFiles(files);}}
        ownerId={currentUser.id} view={conversationView} conversationId={selectedConversationId} conversationTitle={conversationTitle} mode={conversationMode}
        onModeChange={async mode=>{if(conversationView==='new'&&(assistant||await confirmWorkbenchLeave())){if(!assistant)workspace.discardDraft();setReplyDraft(null);setConversationMode(mode);}}}
        onEntryMode={setConversationMode}
        projects={projects} projectId={conversationProjectId} task={conversationTask} tasks={conversationTasks} tasksEnabled={enabledModules.tasks&&workspace.tasksAvailable}
        onTaskChange={afterLeave(id=>{workspace.discardDraft();setSelectedTaskId(id);})}
        workspace={workspace} onProjectChange={async id=>{if(conversationView!=='new')return;if(!replyDraft){if(!await confirmWorkbenchLeave())return;workspace.discardDraft();}setCurrentProjectId(id);}}
        onAccessLost={()=>{workspace.handleLost({status:401});}} /></div>}
      {section === "knowledge" && enabledModules.knowledge && <KnowledgeScreen {...screenChrome} scopeTab={knowledgeScope} onScopeTabChange={setKnowledgeScope} selectedTitle={selectedKnowledgeTitle} onSelectedTitleChange={setSelectedKnowledgeTitle} />}
      {(section==='workbench'||assistant==='session') && enabledModules.workbench && <div hidden={assistant==='session'} className={`workbench-chat-slot${assistant==='full'?' is-covered':''}`} inert={assistant==='full'||assistant==='modal'}><WorkbenchScreen {...screenChrome} currentUser={currentUser} statuses={visibleWorkbenchStatuses} dataState={workbenchViewState} selectedId={selectedWorkbenchId} onSelectedIdChange={afterLeave(id=>{setSelectedWorkbenchId(id);setOpenedWorkbenchId(null);})} openedWorkbenchId={openedWorkbenchId} onOpenedWorkbenchIdChange={afterLeave(setOpenedWorkbenchId)} workbenchPages={workbenchPages} onWorkbenchPageChange={afterLeave(setWorkbenchPage)} airesultsLanding={airesultsLanding} onEnterWorkbench={enterWorkbench} />{assistantAllowed&&(!assistant||assistant==='closed')&&<WorkbenchChatLauncher continuing={assistant==='closed'&&conversationView==='existing'} buttonRef={assistantLauncher} onOpen={()=>void openAssistant()}/>}</div>}
      {section === 'tasks' && enabledModules.tasks && !workspace.denied && <TaskBoardScreen {...screenChrome} ownerId={currentUser.id} tasks={tasks} projects={projects} conversations={conversations} dataState={workspace.taskState} selectedTask={selectedTask}
        detailContainer={taskDetailsContainer} runId={selectedTaskRunId} onRunChange={afterLeave(setSelectedTaskRunId)} onTaskSaved={workspace.taskSaved}
        chatEnabled={enabledModules.chat} onNewTask={afterLeave(projectId=>{newConversation(projectId);setConversationMode('工作');})} onDataRetry={()=>void workspace.reload().catch(()=>{})} onSelectedTaskChange={afterLeave(task=>{setSelectedTaskId(task.id);setSelectedTaskRunId(null);})}
        onTaskInspect={async(task,runId)=>{if(!await confirmWorkbenchLeave())return false;setSelectedTaskId(task.id);setSelectedTaskRunId(runId??null);openContext();return true;}}
        onTaskOpen={afterLeave(openTask)} onAccessLost={workspace.handleTaskLost} />}
      {workspace.denied && <PageState error>授权已失效，正在清理当前工作区。</PageState>}
      {projectDialog!==undefined && enabledModules.chat && !workspace.denied && <ProjectDrawer project={projects.find(row=>row.id===projectDialog)??null} owner={currentUser.id} conversations={conversations} tasks={tasks} tasksReady={workspace.tasksAvailable&&workspace.taskState==='ready'} onSaved={project=>{workspace.projectSaved(project);if(projectDialog===null)setCurrentProjectId(project.id);else if(typeof projectDialog==='object'&&selectedConversation?.id===projectDialog.associateWith)projectAssociation.change(selectedConversation,project.id);}} onClose={()=>setProjectDialog(undefined)} onNewConversation={newConversation} onConversation={id=>openConversation(id,undefined,true)} onTask={openTask} onAccessLost={()=>workspace.handleLost({status:401})} /> }
      <ContextSidebar
        section={section}
        conversationTitle={conversationView === "new" ? (conversationMode === "聊天" ? "新聊天" : "新工作") : conversationTitle}
        onOpenNavigation={openNavigation}
        workContentRef={setWorkContent}
        open={contextOpen&&contextSection&&!mobileOpen}
        closing={contextClosing&&contextSection&&!mobileOpen}
        onClose={closeContext}
        taskContentRef={setTaskDetailsContainer}
        knowledgeCopy={knowledgeCopy}
        knowledgeItem={knowledgeItems.find((item) => item.title === selectedKnowledgeTitle) ?? knowledgeItems[0]}
        task={selectedTask}
        focusRequest={contextFocus}
      />
      </div>
      <GlobalSearchDialog
        owner={currentUser.id}
        open={globalSearchOpen}
        enabledModules={enabledModules}
        projects={projects}
        conversations={conversations}
        tasks={tasks}
        workbenchStatuses={visibleWorkbenchStatuses}
        onClose={() => setSearchOpen(false)}
        onSelect={async (result) => {
          if (!await confirmWorkbenchLeave()) return;
          if(result.file){
            newConversation();setLibraryFiles([result.file]);
          } else if (result.kind === "conversation") {
            openConversation(result.sourceId);
          } else if (result.kind === "project") {
            newConversation(result.sourceId);
          } else if (result.kind === "knowledge") {
            const item = knowledgeItems.find((knowledgeItem) => knowledgeItem.title === result.sourceId);
            setKnowledgeScope(item?.scope === "公共知识" ? "公共" : "个人");
            setLibraryView("knowledge");
            showSection("knowledge");
            setSelectedKnowledgeTitle(result.sourceId);
          } else if (result.kind === "workbench") {
            setSelectedWorkbenchId(result.sourceId as WorkbenchId);
            showSection("workbench");
            if(result.id!==`workbench:${result.sourceId}`){
              setOpenedWorkbenchId(result.sourceId as WorkbenchId);
            }
          } else {
            const task=tasks.find(row=>row.id===result.sourceId);if(task)openTask(task);
          }
        }}
      />
      {settingsOpen && <SettingsDialog initialTab={settingsOpen} conversationManagement={enabledModules.chat&&!workspace.denied?{conversations,projects,state:workbenchDataState,onUpdate:changeConversation,onDelete:removeConversation,onRetry:workspace.reload,onAccessLost:workspace.handleLost}:undefined} currentUser={currentUser} onUserChanged={onUserChanged} serviceConnection={serviceConnection} moduleStatuses={moduleStatuses} moduleRegistryState={moduleRegistryState} workbenchStatuses={workbenchStatuses} workbenchRegistryState={workbenchRegistryState} uiFontSize={uiFontSize} onUiFontSizeChange={setUiFontSize} onClose={() => setSettingsOpen(null)} onOpenProfile={() => { setSettingsOpen(null); setPersonalProfileOpen(true); }} />}
      {feedbackOpen && <Suspense fallback={null}><FeedbackDialog key={feedbackAccess.revision} chatEnabled={enabledModules.chat} draft={feedbackDraft} onDraftChange={setFeedbackDraft} currentUser={currentUser} context={activeWorkbenchId ? assistantContext : sectionNavigation.find(item=>item.id===section)?.label??"工作台"} version={serviceConnection.state === "online" ? serviceConnection.health.api_version : "未知"} onClose={closeFeedback} onUnreadChanged={refreshUnread} /></Suspense>}
      {personalProfileOpen && <ProfileDialog onClose={() => setPersonalProfileOpen(false)} onUserChanged={onUserChanged} onPasswordChanged={onPasswordChanged} beforePasswordChange={confirmWorkbenchLeave} onLogout={afterLeave(onLogout)} />}
    </div></LibraryNav.Provider></ModuleAccess.Provider>
  );
}

function GlobalSearchDialog({
  owner,
  open,
  enabledModules,
  projects,
  conversations,
  tasks,
  workbenchStatuses,
  onClose,
  onSelect,
}: {
  owner:string;
  open: boolean;
  enabledModules: ModuleVisibility;
  projects: Project[];
  conversations: Conversation[];
  tasks: TaskItem[];
  workbenchStatuses: WorkbenchStatus[];
  onClose: () => void;
  onSelect: (result: GlobalSearchResult) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("全部");
  const [remote,setRemote]=useState<{key:string;rows:SearchRecord[];error:string}|null>(null);
  const files=enabledModules.library&&(scope==='全部'||scope==='文件');
  const key=JSON.stringify([owner,query.trim(),files]);
  const searching=open&&!!query.trim()&&files;
  useEffect(()=>{
    setRemote(null);if(!searching)return;
    const controller=new AbortController();
    const timer=setTimeout(()=>void searchRecords(query.trim(),files,owner,controller.signal).then(value=>{if(!controller.signal.aborted)setRemote({key,...value});}),200);
    return()=>{clearTimeout(timer);controller.abort();};
  },[key,searching,files,owner,query]);
  const found=remote?.key===key?remote:null;
  const pending=searching&&!found;
  const {contentRef,height}=useMeasuredContent(open&&!pending);


  // layout effect：在 View Transition 的同一帧里打开/关闭，搜索窗才能作为新画面被捕获
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery("");
      setScope("全部");
      openModal(dialog);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const projectTitle = (projectId: string | null) => projects.find((project) => project.id === projectId)?.title;
  const conversationTitleById = (conversationId: string) => conversations.find((conversation) => conversation.id === conversationId)?.title;
  const entry=(kind:SearchResultKind,sourceId:string,title:string,meta:string,keywords=''):GlobalSearchResult=>({id:kind+':'+sourceId,sourceId,kind,scope:({conversation:'会话',project:'项目',knowledge:'知识',workbench:'工作台',task:'任务',file:'文件'} as const)[kind],title,meta,keywords});
  const results = [
    ...conversations.filter(row=>!row.archived).reverse().map(row=>entry('conversation',row.id,row.title,`会话 · ${projectTitle(row.project_id)??'未关联项目'}`)),
    ...projects.filter(row=>!row.removed).map(row=>entry('project',row.id,row.title,`项目 · ${conversations.filter(item=>item.project_id===row.id&&!item.archived).length} 个会话`)),
    ...knowledgeItems.map(row=>entry('knowledge',row.title,row.title,`${row.scope} · ${row.updated}`,`${row.tags.join(' ')} ${row.project??''}`)),
    ...workbenches.filter(row=>workbenchStatuses.some(status=>status.id===row.id&&status.mode!=='off')).map(row=>entry('workbench',row.id,row.title,`${row.department} · 工作台`,`${row.summary} ${row.modules.join(' ')} ${row.source} ${row.output}`)),
    ...[...tasks].reverse().map(row=>entry('task',row.id,taskTitle(row),`任务 · ${projectTitle(row.project_id)??conversationTitleById(row.conversation_id)??'未关联项目'}`,row.objective)),
  ];
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleResults = [...(found?.rows??[]),...results.filter((result) => {
    const moduleEnabled = result.scope === "知识"
      ? enabledModules.knowledge
      : result.scope === "工作台"
          ? enabledModules.workbench
          : result.scope === "任务"
          ? enabledModules.tasks
          : enabledModules.chat;
    const scopeMatches = scope === "全部" || result.scope === scope;
    return moduleEnabled && scopeMatches && (!normalizedQuery || `${result.title} ${result.meta} ${result.keywords??''}`.toLocaleLowerCase().includes(normalizedQuery));
  }).slice(0, 12)];
  const scopes: SearchScope[] = ["全部"];
  if (enabledModules.chat) scopes.push("会话", "项目");
  if (enabledModules.library) scopes.push("文件");
  if (enabledModules.knowledge) scopes.push("知识");

  if (enabledModules.workbench) scopes.push("工作台");
  if (enabledModules.tasks) scopes.push("任务");

  useEffect(()=>{if(scope==='文件'&&!enabledModules.library)setScope('全部');},[scope,enabledModules.library]);
  const chooseResult = (result: GlobalSearchResult) => {
    onSelect(result);
    onClose();
  };

  return (
    <dialog
      className="global-search-dialog"
      ref={dialogRef}
      aria-labelledby="global-search-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section className="global-search" aria-label="全局搜索">
        <h1 className="sr-only" id="global-search-title">全局搜索</h1>
        <div className="global-search__input-row">
          <Search size={18} />
          <input
            ref={inputRef}
            aria-label="搜索全部内容"
            placeholder="搜索会话、业务记录和文件名称"
            maxLength={128}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && visibleResults[0]) chooseResult(visibleResults[0]); }}
          />
          <button className="icon-button" type="button" aria-label="关闭全局搜索" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="global-search__scope-row">
          <div className="global-search__scopes" role="group" aria-label="搜索范围">
            {scopes.map((item) => <button className={scope === item ? "is-active" : ""} type="button" key={item} aria-pressed={scope === item} onClick={() => { setScope(item); inputRef.current?.focus(); }}>{item}</button>)}
          </div>
          <span role="status">{pending?'搜索中…':`${visibleResults.length} 项${searching?' · 业务及文件每类最多 5 项':''}`}</span>
        </div>
        <div className="global-search__results" aria-label="搜索结果" aria-busy={pending} style={{height:height?height+14:'auto',transition:'height var(--motion-fast) var(--ease-out)'}}>
          <div ref={contentRef}>
          {found?.error&&<PageState error>{found.error}</PageState>}
          {visibleResults.map((result) => (
            <button type="button" key={result.id} onClick={() => chooseResult(result)}>
              <span className="global-search__result-icon"><SearchResultIcon kind={result.kind} /></span>
              <span className="global-search__result-copy"><strong>{result.title}</strong><small>{result.meta}</small></span>
              <span className="global-search__result-scope">{result.scope}</span>
            </button>
          ))}
          {visibleResults.length === 0 && (!searching||found)&&!found?.error && <div className="global-search__empty"><Search size={20} /><strong>没有匹配内容</strong><p>换一个关键词或搜索范围试试。</p></div>}
          </div>
        </div>
      </section>
    </dialog>
  );
}

function SearchResultIcon({ kind }: { kind: SearchResultKind }) {
  if (kind === "conversation") return <MessageCircle size={16} />;
  if (kind === "project") return <FolderClosed size={16} />;
  if (kind === "knowledge"||kind === "file") return <LibraryBig size={16} />;
  if (kind === "workbench") return <PanelsTopLeft size={16} />;
  if (kind === "task") return <FolderKanban size={16} />;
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
