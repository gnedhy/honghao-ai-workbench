import {flushSync} from 'react-dom';
import {Blank} from '../components/Blank';
import type {ProjectPageProps} from '../chat/ProjectPage';
import type {ProjectAsk} from '../workbenches/projectAsk';
import {TeamDrop,TeamShare} from '../chat/teamShare';
import {lessMotion} from '../motion';
import {ComposerMove} from '../chat/ComposerMove';
import {useHeldCard} from '../chat/heldCard';
import {useKeptDraft,type PickedSkill} from '../chat/keptDraft';
import {PluginIcon} from '../components/PluginIcon';
import {ThreadTitle} from '../chat/ThreadTitle';
import type {Scope} from '../chat/ChatFacts';
import {useAnswerSourceCache} from '../chat/useAnswerSourceCache';
import {ModuleAccess} from '../moduleAccess';
import {loadingText,messageText} from '../chat/messagePresentation';
import {startTransition,Fragment,lazy,Suspense,useCallback,useContext,useEffect,useEffectEvent,useLayoutEffect,useMemo,useRef,useState,type ClipboardEvent,type DragEvent} from 'react';
import {useSheetMode} from '../components/sheet';
import {ChevronDown,ChevronUp,ChevronLeft,Maximize,Pencil,List,MessageCircle,Target,X} from '../icons';
import {createClientId} from '../clientId';
import {Composer,RemovableTag} from '../components/Composer';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {TopBar,type ScreenChromeProps} from '../components/TopBar';
import {useConversationExecution} from '../chat/useConversationExecution';
import {useMessageDraft} from '../chat/useMessageDraft';
import type {useChatWorkspace} from '../chat/useChatWorkspace';
import type {ConversationView,CurrentUser,Project,TaskItem} from '../types';
import {taskLabel,taskStatusLabel,taskTitle} from '../taskPresentation';
import type {PlanView} from '../chat/PlanCard';
import {EXECUTE_PLAN,planMarks} from '../chat/plans';
import {Said,UserMessage} from '../chat/UserMessage';
import {splitQuote,withQuote} from '../chat/quoted';
import {Steady} from '../chat/Steady';
import {DropHere} from '../components/DropHere';
import {handOver,lookingSteps,mayArrange,mayBeWork,maySort,mayWecom,placeWork,sortSentence,useChatWork,type ArrangeItem,type WecomAsk} from '../chat/useChatWork';
import type {HandOffDraft} from '../chat/ChatWork';
import {ChatFacts,ExecutionQuestion,HandOff,MemoryUpdates,preloadParts,SelectionBar,WecomCard,WorkCard} from '../chat/onDemand';
import {useWecomActions} from '../chat/wecomApi';
import {RunActivity} from '../chat/RunActivity';
import {useModelSelection} from '../chat/ModelSelection';
import {FileVersions,useWorkspaceFiles} from '../chat/WorkspaceFiles';
import {type FileVersion} from '../chat/fileVersions';

import MessageBody,{preloadReply} from '../chat/LazyMessageBody';
import {ConversationMap} from '../chat/ConversationMap';
import {Bell} from '../notices/Bell';
import {loadNotices,useWatchedTasks,type Notice} from '../notices/notices';
import type {PageQuestion} from '../chat/PageComposer';
import type {Work} from '../workbenches/workManagementShared';
import {Buddy,HomeGreeting,HomePrompts} from '../chat/HomeStart';
import type {PresetPrompt} from '../chat/HomePrompts';
import {FileInto,mentioned} from '../chat/FileInto';
import {keepJust,type Just} from '../chat/justDone';
import {acceptTask,fetchJson,workspaceHeaders,type ConversationUpdate} from '../api';
import {toast} from '../components/Toaster';
import {ProjectPill} from '../components/ProjectPill';
const ArrangeCard=lazy(()=>import('../workbenches/ArrangeCard'));
const WecomAskCard=lazy(()=>import('../workbenches/workManagementWecom'));
const ProjectCard=lazy(()=>import('../workbenches/ProjectCard'));
const SkillPick=lazy(()=>import('../chat/SkillPick'));
/** 刚打开时先画最后几条：字数够铺满一屏就停，最多 6 条 */
const firstShown=(rows:{content:string}[])=>{let words=0,count=0;while(count<6&&count<rows.length&&(count<2||words<1500))words+=rows[rows.length-++count].content.length;return Math.max(2,count);};
const scrollBehavior=()=>lessMotion()?'instant':'smooth';
/** 聊天里还等着他办的：提问、计划、验收。 */
const waiting=(node:HTMLElement)=>[...node.querySelectorAll<HTMLElement>('.ask-form,.chat-work[data-state=wait]:not(:has(.ask-form)),.chat-work[data-state=review]')];
const ProjectPage=lazy(()=>import('../chat/ProjectPage'));

export function ConversationScreen({projectPage,picks,onNewChat,onPlugins,onNotice,asking,onAsked,onUnsent,user,away=false,arranges=false,onArrangeMore,onJust,onOpenConversation,onConversation,pinned=false,onNewProject,inspector,savedDraft,admin=false,grantKey,onOpenSource,pageAnswer,view,conversationId,conversationTitle,mode,onEntryMode,projects,projectId,onProjectChange,ownerId,workspace,task,tasks,tasksEnabled,onTaskChange,onAccessLost,creationSkill,onCreationConsumed,starter,onStarterConsumed,libraryFiles,quoteFrom,onQuoteConsumed,onLibraryFilesConsumed,...chrome}: ScreenChromeProps & {
  inspector?:{scopes:Scope[]};onConversation?:(changes:ConversationUpdate)=>Promise<boolean>;pinned?:boolean;onNewProject?:()=>void;
  onNewChat?:()=>void;
  /** 别的页面底部输入框里问的一句：在这里发出去。 */
  asking?:PageQuestion|null;onAsked?:()=>void;
  /** 新对话里有一句还没发出去 */onUnsent?:(unsent:boolean)=>void;user:CurrentUser;/** 连不上系统 */away?:boolean;/** 能不能安排人做事 */arranges?:boolean;onArrangeMore?:(work:Partial<Work>)=>void;/** 主页上刚安排好的那一件 */onJust?:(just:Just)=>void;
  /** 主页长条里的通知点了去哪。 */
  onNotice?:(notice:Notice)=>void;
  admin?:boolean;grantKey:string;
  onOpenSource?:(scope:import('../types').WorkbenchId)=>void;
  savedDraft?:{draft:string};/** 在别的页面上问的：先是卡片，再开在旁边，或者占满一屏 */pageAnswer?:{view:'card'|'closed'|'side'|'full';page:string;context?:string;close:()=>void;open:()=>void;expand:()=>void;back:()=>void};
  onPlugins?:()=>void;creationSkill:import('../chat/Skills').Skill|null;onCreationConsumed:()=>void;/** 从插件页带过来的一句话，先放进输入框，改好再发 */starter?:string|null;onStarterConsumed?:()=>void;
  onOpenConversation:(id:string,draft?:string)=>void;
  libraryFiles:FileVersion[]|null;onLibraryFilesConsumed:()=>void;/** 从第二大脑带过来的一条，放在输入框上方 */quoteFrom?:string|null;onQuoteConsumed?:()=>void;
  view:ConversationView;conversationId:string|null;conversationTitle:string;mode:'聊天'|'工作';onEntryMode:(mode:'聊天'|'工作')=>void;
  /** 打开某个项目：上面是项目页，下面的输入框说一句就归到它 */projectPage?:Omit<ProjectPageProps,'teamwork'>&{teamwork?:Omit<NonNullable<ProjectPageProps['teamwork']>,'onEdit'>};
  projects:Project[];/** 「归到项目」能选的，含团队项目 */picks:Project[];projectId:string|null;onProjectChange:(id:string|null)=>void;ownerId:string;
  workspace:ReturnType<typeof useChatWorkspace>;task:TaskItem|null;tasks:TaskItem[];tasksEnabled:boolean;onTaskChange:(id:string)=>void;onAccessLost:()=>void;
}) {
  const access=useContext(ModuleAccess);
  const sourceCache=useAnswerSourceCache(ownerId,conversationId,grantKey,inspector?.scopes,workspace.handleLost);
  const {messagesState,projectAssociation}=workspace;
  // 主页上正开着引导页时先不加载，免得它的动画卡一下
  const guiding=view==='new'&&user.companion===null&&!user.is_ai;
  useEffect(()=>{if(messagesState!=='ready'||guiding)return;const timer=setTimeout(()=>{preloadReply();preloadParts();},3000);return ()=>clearTimeout(timer);},[messagesState,guiding]);
  const panel=useRef<HTMLElement>(null);const scroller=useRef<HTMLDivElement>(null);
  const [dropping,setDropping]=useState('');const dragDepth=useRef(0);const presetText=useRef('');
  const answerView=pageAnswer?.view,card=answerView==='card';
  const messages=useMemo(()=>workspace.messages.filter(message=>message.conversation_id===conversationId),[workspace.messages,conversationId]);
  const about=useMemo(()=>projectId?null:mentioned(messages.filter(row=>row.role==='user').slice(1).map(messageText),projects.filter(row=>row.owner_id===ownerId&&!row.removed)),[messages,projectId,projects,ownerId]);
  // 开在旁边时换了一段聊天：内容轻轻换上来
  const beside=useRef<string|null>(null);
  useEffect(()=>{const was=beside.current;beside.current=answerView==='side'?conversationId:null;if(was&&beside.current&&was!==conversationId&&!lessMotion())scroller.current?.animate({opacity:[0,1]},{duration:200});},[answerView,conversationId]);
  const [skillPicker,setSkillPicker]=useState(false);
  const [skills,setSkills]=useState<PickedSkill[]>([]);
  const [skillError,setSkillError]=useState('');
  const [executionMode,setExecutionMode]=useState<import('../types').ExecutionMode>('default');
  const modeName=executionMode==='goal'?'目标':'计划';
  const modeLabel=modeName+'模式';
  useEffect(()=>{if(view==='new'||mode==='聊天')setExecutionMode('default');},[ownerId,conversationId,view,mode,workspace.draftEpoch]);
  const [selectedInput,setSelectedInput]=useState<string|null>(null);
  const [retrying,setRetrying]=useState(false);const [retryError,setRetryError]=useState('');
  const [acceptBusy,setAcceptBusy]=useState(false);const acceptOperation=useRef(false);
  // 重新生成和从这里新开会话共用一个忙碌状态，避免连点
  const [replyBusy,setReplyBusy]=useState(false);const replyOperation=useRef(false);
  const replyAction=async(action:()=>Promise<void>,failure:string)=>{
    if(replyOperation.current)return;replyOperation.current=true;setReplyBusy(true);
    try{await action();}
    catch(error){if(!workspace.handleLost(error))toast((error as {status?:number}).status===409&&(error as Error).message||failure,{tone:'error'});}
    finally{replyOperation.current=false;setReplyBusy(false);}
  };
  // 与 AI工作共用验收接口；失败时重读任务，按最新状态提示
  const acceptReply=async(target:TaskItem,runId:string)=>{
    if(acceptOperation.current)return;
    acceptOperation.current=true;setAcceptBusy(true);
    try{
      const saved=await acceptTask(target,runId,ownerId);workspace.taskSaved(saved);toast('已验收通过，任务已完成。',{tone:'success'});
    }catch(error){
      if(workspace.handleTaskLost(error))return;
      try{
        const saved=await fetchJson<TaskItem>(`/api/tasks/${target.id}`,{headers:workspaceHeaders(ownerId)});workspace.taskSaved(saved);
        if(saved.status==='completed'&&saved.latest_run===runId)toast('已验收通过，任务已完成。',{tone:'success'});
        else toast('AI 又改了一版，看过最新的再验收',{tone:'error'});
      }catch(reread){if(!workspace.handleTaskLost(reread))toast('还不知道有没有通过，去 AI工作看一眼',{tone:'error'});}
    }finally{acceptOperation.current=false;setAcceptBusy(false);}
  };
  const retryRequest=useRef<{messageId:string;key:string}|null>(null);const retryBusy=useRef(false);
  const inputs=messages.filter(message=>message.role!=='assistant'&&message.role!=='tool'&&!message.run_id&&message.accepted!==false);
  const latestInput=inputs.at(-1);
  const input=inputs.find(message=>message.id===workspace.active?.input_message_id)??inputs.find(message=>message.id===selectedInput)??latestInput;
  const inputIndex=messages.findIndex(message=>message.id===input?.id);
  const nextInput=messages.findIndex((message,index)=>index>inputIndex&&message.role==='user'&&!message.run_id);
  const hasReply=inputIndex>=0&&messages.slice(inputIndex+1,nextInput<0?undefined:nextInput).some(message=>message.role==='assistant');
  const readonly=view==='existing'&&workspace.conversations.find(row=>row.id===conversationId)?.owner_id!==ownerId;
  const eligible=view==='existing'&&!readonly&&Boolean(input);
  const modelSelection=useModelSelection(ownerId,onAccessLost);
  // 手机上模型与推理强度放到页头标题下方，输入框只留「+」和发送（移动端方案 P10）。
  const phone=useSheetMode();
  const execution=useConversationExecution(ownerId,eligible?conversationId??undefined:undefined,eligible?input?.id:undefined,workspace.refreshExecution,onAccessLost,workspace.executionRevision,modelSelection.selection);
  const question=eligible&&execution.confirmed&&execution.active&&!execution.run?.stop_requested?execution.run?.question:null;
  const binding=`${ownerId}/${view}/${conversationId}/${workspace.draftEpoch}`;
  // 同一个输入框：直接问就回答，要做的事先出一张卡片；开始以后在后台做，进度和成果留在这段聊天里
  const takesWork=tasksEnabled&&!readonly;
  const {actions:wecomActions,change:changeAction}=useWecomActions(view==='existing'&&access.mcp?conversationId:null,ownerId,`${messages.length}${execution.active}`);
  const {works,refresh:refreshWorks}=useChatWork(view==='existing'&&mode==='聊天'&&tasksEnabled&&!readonly?conversationId:null,ownerId,workspace.handleTaskLost);
  useWatchedTasks(works.map(row=>row.task.id).join(' '));
  const workSpots=useMemo(()=>placeWork(messages,works),[messages,works]);
  const origin=workspace.conversations.find(row=>row.id===conversationId)?.origin_conversation_id;
  const cardPlace=`${ownerId}/${conversationId??(pageAnswer?'answer/'+pageAnswer.page:projectPage?'project/'+projectPage.project.id:'home')}`;
  const [handoff,setHanding]=useHeldCard<{composed:boolean;draft:HandOffDraft}>('work/'+cardPlace);
  const [plan,setArranging]=useHeldCard<{text:string;items:ArrangeItem[];lead?:string}>('arrange/'+cardPlace);
  const [wecomAsk,setWecomAsk]=useHeldCard<{text:string;ask:WecomAsk;turn:number;lead?:string}>('wecom/'+cardPlace);
  const [sorting,setSorting]=useState<string|null>(null);
  const looking=sorting===binding;
  const currentBinding=useRef(binding);currentBinding.current=binding;
  const files=useWorkspaceFiles(binding,ownerId,task?task.project_id:projectId,workspace.handleLost);
  const selectSaved=files.selectSaved;
  const inputAllowed=(input?.mode!=='work'||tasksEnabled)
    && (!input?.file_ids?.length||access.library) && (!input?.skill_ids?.length||access.skills);
  const steering=eligible&&inputAllowed&&!files.pending&&!files.busy&&!files.ids.length&&!skills.length&&messagesState==='ready'&&execution.confirmed&&!execution.busy
    && execution.run?.status==='running'&&execution.run.phase==='generating'&&!execution.run.stop_requested&&!question;
  // 从回复里选中的一段话，放在输入框上方，随下一个问题一起发
  const [quoting,setQuoting]=useState<{conversation:string|null;text:string}|null>(null);
  const quote=quoting&&quoting.conversation===conversationId?quoting.text:'';
  const draft=useMessageDraft(binding,{
    steerRun:steering?execution.run?.id:undefined,
    sourceContext:pageAnswer?.context,
    conversationId:view==='existing'?conversationId:null,projectId,mode:mode==='工作'?'work':'chat',taskId:mode==='工作'?task?.id:undefined,selection:modelSelection.selection,fileIds:files.ids,executionMode:mode==='工作'?executionMode:'default',skillIds:access.skills&&mode==='工作'?skills.map(skill=>skill.id):[]
  },workspace.accept,workspace.handleLost,{dirty:files.dirty,busy:files.busy,pending:files.pending},savedDraft?.draft,value=>quote?withQuote(quote,value):value);
  const outgoing=!readonly&&(mode!=='工作'||tasksEnabled)?draft.outgoing:null;
  // 在别的页面问的那句，要等模型读出来才发；读不出来时照样留着这句，给一个「再发一次」
  // 上次断网时模型没读出来，换一句再问时先重新读一次
  const readAgain=useEffectEvent(()=>{if(modelSelection.failed)modelSelection.reload();});
  useEffect(()=>{if(asking)readAgain();},[asking]);
  // 从别的页面直接问的那句没发出去，收起来就不要了，不然之后离开时会问一句看不见的话
  const shut=pageAnswer?.view==='closed',dropStuck=useEffectEvent(()=>{if(draft.stuck)workspace.discardDraft();});
  useEffect(()=>{if(shut)dropStuck();},[shut]);
  const held=asking&&view==='new'&&!outgoing?asking.text:null,heldStuck=held!==null&&modelSelection.failed;
  const said=outgoing??held??(readonly?null:draft.stuck||null),welcome=view==='new'&&!said&&!card;
  const unsent=view==='new'&&Boolean(said);
  useEffect(()=>onUnsent?.(unsent),[unsent,onUnsent]);
  const startingReply=eligible&&!outgoing&&!hasReply&&!execution.run&&!input?.execution_status&&!execution.error&&!workspace.startIssue&&(draft.busy||!execution.confirmed);
  const pendingLabel=outgoing||held!==null&&!heldStuck?'正在看这句话':startingReply?'正在准备':null;
  // 从一条提问新开会话后，光标直接落在带过来的那句话末尾
  const forkedTo=useRef<string|null>(null);
  const focusInput=()=>{
    const field=panel.current?.querySelector<HTMLTextAreaElement>('.composer textarea');field?.focus();
    field?.setSelectionRange(field.value.length,field.value.length);
  };
  useEffect(()=>{
    if(!conversationId||forkedTo.current!==conversationId)return;forkedTo.current=null;focusInput();
  },[conversationId]);
  const setDraftValue=draft.setValue;
  const skillProject=task?task.project_id:projectId;
  const skillScope=`${access.skills}/${skillProject}/${mode}`;
  const previousScope=useRef({binding,skillScope});
  useLayoutEffect(()=>{
    const sameDraft=previousScope.current.binding===binding;
    if(sameDraft&&previousScope.current.skillScope===skillScope)return;
    previousScope.current={binding,skillScope};
    setSkills([]);setSkillPicker(false);setSkillError('');
  },[binding,skillScope]);
  const restoreFiles=files.restore;
  useKeptDraft(cardPlace,binding,draft.outgoing?null:{text:draft.value,files:files.entries,skills,quote,mode:executionMode},saved=>{
    setDraftValue(saved.text);setSkills(saved.skills??[]);restoreFiles(saved.files);
    if(saved.quote)setQuoting({conversation:conversationId,text:saved.quote});
    if(view==='new')setExecutionMode(saved.mode??'default');
  });
  // 放在草稿放回来之后：带过来的文件加在原来的文件后面，不被草稿盖掉
  useEffect(()=>{if(access.library&&libraryFiles){selectSaved(libraryFiles);onLibraryFilesConsumed();}},[access.library,libraryFiles,selectSaved,onLibraryFilesConsumed]);
  useEffect(()=>{if(quoteFrom){setQuoting({conversation:conversationId,text:quoteFrom});onQuoteConsumed?.();requestAnimationFrame(focusInput);}},[quoteFrom,conversationId,onQuoteConsumed]);
  useEffect(()=>{if(access.skills&&creationSkill){
    const {id,title,slug}=creationSkill;
    const text=slug==='skill-creator'?'我想做一个技能：':'';
    setSkills(rows=>[...rows.filter(row=>row.id!==id),{id,title}]);if(text)setDraftValue(text);requestAnimationFrame(focusInput);onCreationConsumed();
  }},[access.skills,creationSkill,setDraftValue,onCreationConsumed]);
  useEffect(()=>{if(starter){setDraftValue(starter);onStarterConsumed?.();requestAnimationFrame(focusInput);}},[starter,setDraftValue,onStarterConsumed]);
  const changing=execution.active||execution.busy||draft.busy||files.busy||retrying;
  const disabled=readonly||execution.active||execution.busy||draft.busy||retrying||looking||!modelSelection.ready||messagesState!=='ready'||Boolean(eligible&&!execution.confirmed)||(mode==='工作'&&(!tasksEnabled||tasks.length>1&&!task));
  const entered=useRef<string|null>(null);
  const entryMode=useRef(onEntryMode);entryMode.current=onEntryMode;
  useEffect(()=>{
    if(view==='new'){entered.current=null;return;}
    if(view==='existing'&&conversationId&&entered.current!==conversationId&&messagesState==='ready'){
      if(latestInput){entered.current=conversationId;setExecutionMode(latestInput.execution_mode??'default');entryMode.current(task||latestInput.mode==='work'?'工作':'聊天');}
    }
  },[conversationId,view,messagesState,latestInput,task]);
  useEffect(()=>{setSelectedInput(null);},[conversationId]);
  const follow=useRef(true);const scrolledTo=useRef(0);
  const [visibleInput,setVisibleInput]=useState<string|null>(null);
  const [missed,setMissed]=useState('');
  // 长聊天刚打开时先画最后几条，前面的分小份补上，不让手机停住
  const [tail,setTail]=useState<{id:string|null;count:number}>({id:null,count:0}),shownCount=tail.id===conversationId?tail.count:firstShown(messages),unseen=Math.max(0,messages.length-shownCount),any=messages.length>0;
  useEffect(()=>{
    if(!any||shownCount===Infinity)return;
    const frame=requestAnimationFrame(()=>startTransition(()=>setTail({id:conversationId,count:unseen>6?shownCount+6:Infinity})));
    return()=>cancelAnimationFrame(frame);
  },[any,conversationId,shownCount,unseen]);
  // 苹果的浏览器在上面补内容时不会自己稳住位置：已经往上翻的人，眼前那段不能跳
  const tall=useRef(0);
  useLayoutEffect(()=>{
    const node=scroller.current;if(!node||CSS.supports('overflow-anchor','auto'))return;
    if(!follow.current&&tall.current)node.scrollTop+=node.scrollHeight-tall.current;
    tall.current=shownCount===Infinity?0:node.scrollHeight;
  },[shownCount]);
  function updateScroll(node: HTMLDivElement, scrolled=false) {
    const remaining = Math.max(0, node.scrollHeight - node.clientHeight - node.scrollTop);
    // 只有往上滚才停止跟随：内容长得快时，自动滚动后也会暂时离底部较远
    if(scrolled && (remaining < 60 || node.scrollTop < scrolledTo.current)) follow.current = remaining < 60;
    scrolledTo.current = node.scrollTop;
    // 有等他回答、确认、验收的事不在眼前时，按钮上直接说
    const box=node.getBoundingClientRect(),wait=waiting(node).find(one=>{const at=one.getBoundingClientRect();return at.bottom<box.top+42||at.top>box.bottom-46;});
    setMissed(wait?`${wait.getBoundingClientRect().top<box.top+42?'up':'down'}:${wait.matches('.ask-form')?'有 1 处等你回答':wait.matches('[data-state=wait]')?'有 1 份计划等你看':'有 1 件等你验收'}`:'');
    node.toggleAttribute('data-history', Boolean(wait)||!follow.current && remaining > 260);
    node.style.setProperty('--fade-top', Math.min(40, Math.max(0, node.scrollTop)) + 'px');
    node.style.setProperty('--fade-bottom', Math.min(40, remaining) + 'px');
  }
  useLayoutEffect(()=>{ follow.current=true; },[conversationId]);
  useLayoutEffect(()=>{
    const node=scroller.current;
    if (!node) return;
    const sync=()=>{ if(follow.current) node.scrollTop=node.scrollHeight; updateScroll(node); };
    sync();
    const observer=new ResizeObserver(sync);
    observer.observe(node);
    observer.observe(node.firstElementChild!);
    return ()=>observer.disconnect();
  },[conversationId,welcome]);
  const liveAnchor=execution.run&&messages.filter(row=>row.role==='user'&&row.run_id===execution.run?.id).at(-1)?.id||input?.id;
  const project=projects.find(row=>row.id===projectId),projectTitle=project?.title;
  const [buddySays,setBuddySays]=useState<string|null>(null),companion=user.companion&&user.companion!=='none'?user.companion:null;
  const frozenTitle=projects.find(row=>row.id===task?.project_id)?.title;
  const send=()=>{
    follow.current=true;
    void draft.submit((accepted,unchanged)=>{
      if(unchanged){
        if(savedDraft)savedDraft.draft='';
        setSkills([]);
      }
      setQuoting(null);
      if(!accepted.steerRun){files.clear();setSelectedInput(null);}
    });
  };
  const asked=useRef<PageQuestion|null>(null);
  const [projectAsk,setProjectAsk]=useState<ProjectAsk|null>(null),openedProject=projectPage?.project.id;
  useEffect(()=>setProjectAsk(null),[openedProject]);
  useEffect(()=>{
    if(!asking||asked.current===asking||view!=='new'||files.busy||files.ids.length<asking.files.length||!modelSelection.selection)return;
    const {model,effort}=asking.selection??modelSelection.selection;
    if(modelSelection.selection.model!==model||modelSelection.selection.effort!==effort){modelSelection.pick({model,effort});return;}
    asked.current=asking;onAsked?.();
    void draft.submit(()=>files.clear(),asking.text,undefined,true);
  });
  const submit=async()=>{
    if(looking)return;
    if(files.busy||files.pending)return void toast(files.busy?'文件还在传，传完就能发。':'有文件没传上去，再试一次，或者先拿掉它。',{tone:'info'});
    const written=draft.value.trim();
    // 打开的是已有的工作、正在插话或者要重发上一句，都照原来的发
    const forced=executionMode!=='default'||skills.length>0,wecom=view==='new'&&!card&&access.mcp&&!forced&&!files.entries.length&&mayWecom(written);
    if(!written||!takesWork&&!wecom||steering||draft.unknown||view==='existing'&&mode==='工作')return send();
    const fresh=view==='new'&&maySort(written),people=arranges&&!forced&&(fresh||mayArrange(written));
    if(!forced&&!people&&!wecom&&!fresh&&!mayBeWork(written))return send();
    setSorting(binding);
    const sorted=await sortSentence(written,ownerId,'',wecom).catch(()=>null);
    setSorting(null);
    if(currentBinding.current!==binding)return;
    if(sorted?.kind==='wecom'&&sorted.wecom){setWecomAsk({text:written,ask:sorted.wecom,turn:0});return;}
    if(!takesWork)return send();
    if(people&&sorted?.kind==='arrange'&&sorted.items.length){setArranging({text:written,items:sorted.items});return;}
    if(!forced&&sorted?.kind!=='work')return send();
    const said=messages.filter(row=>row.role==='user'||row.role==='assistant');
    setHanding({composed:true,draft:{text:quote?withQuote(quote,written):written,sorted:sorted?.kind==='work'?sorted:null,messages:said.some(row=>row.role==='assistant')?said.length:0,
      notes:[executionMode!=='default'?modeLabel:'',...skills.map(ref=>ref.title),...files.entries.map(entry=>entry.path.split('/').pop()!)].filter(Boolean)}});
  };
  const startWork=async(order:{title:string;content:string;with_context:boolean;submission_key:string;project_id:string|null})=>{
    if(!handoff)return;
    const {composed,draft:asked}=handoff,chat=view==='existing'?conversationId:null;
    const saved=await handOver(chat,{...order,answer_id:asked.answer,execution_mode:composed?executionMode:'default',file_ids:composed?files.ids:[],skill_ids:composed&&access.skills?skills.map(ref=>ref.id):[]},ownerId,modelSelection.selection);
    keepJust({owner:ownerId,mark:null,chat:saved.conversation.id,title:order.title,note:'AI 正在做 · 今天'});
    await workspace.reload().catch(()=>{});
    if(currentBinding.current!==binding)return;
    if(composed){editText('');setSkills([]);files.clear();setExecutionMode('default');setQuoting(null);}
    setHanding(null);follow.current=true;refreshWorks();
    if(!chat)setTimeout(()=>latest.current.onOpenConversation(saved.conversation.id));
  };
  // 点“猜你想问”直接发送这一句，输入框里的草稿和附件保持不动
  const canFollowUp=!readonly&&!changing&&inputAllowed&&!draft.unknown&&messagesState==='ready';
  const askFollowUp=(value:string)=>{follow.current=true;void draft.submit(accepted=>{if(!accepted.steerRun)setSelectedInput(null);},value);};
  const ended=tasksEnabled&&inputAllowed&&eligible&&execution.confirmed&&execution.run?.phase==='ended'&&input?.id===latestInput?.id?execution.run:null;
  const planRun=ended?.execution_mode==='plan'&&ended.status==='completed'&&ended.plan?ended.id:null;
  const pausedGoal=ended?.execution_mode==='goal'&&ended.goal&&ended.goal.status!=='complete';
  const submitIssue=heldStuck?<p className="thread-note" role="alert"><span>网不好，这句还没发出去，不会重复发</span><button type="button" onClick={modelSelection.reload}>再发一次</button></p>:draft.error&&<p className="thread-note" role="alert"><span>{draft.error}</span>{draft.unknown&&<button type="button" onClick={send}>再发一次</button>}</p>;
  const failed=execution.run?.phase==='ended'&&['failed','blocked'].includes(execution.run.status)&&input?.id===latestInput?.id;
  const retry=async()=>{
    if(!inputAllowed||!failed||!input||!eligible||changing||retryBusy.current)return;
    retryBusy.current=true;setRetrying(true);setRetryError('');
    if(retryRequest.current?.messageId!==input.id)retryRequest.current={messageId:input.id,key:createClientId()};
    try{await workspace.accept({conversationId:conversationId!,projectId,mode:input.mode,taskId:input.task_id??undefined,content:input.content,key:retryRequest.current.key,selection:modelSelection.selection,fileIds:input.file_ids,skillIds:input.skill_ids,executionMode:input.execution_mode});retryRequest.current=null;setSelectedInput(null);}
    catch(error){if(!workspace.handleLost(error))setRetryError('不确定重试上没有，再试一次');}
    finally{retryBusy.current=false;setRetrying(false);}
  };
  const continueRun=async()=>{
    const run=execution.run;
    if(!tasksEnabled||!inputAllowed||!run||!input||changing||retryBusy.current||draft.unknown)return;
    retryBusy.current=true;setRetrying(true);setRetryError('');
    const nextMode=run.execution_mode==='plan'?'default':'goal';
    try{await workspace.accept({conversationId:conversationId!,projectId:task?task.project_id:projectId,mode:'work',taskId:input.task_id??undefined,content:run.execution_mode==='plan'?EXECUTE_PLAN:run.goal!.objective,key:run.id,selection:modelSelection.selection,fileIds:input.file_ids,skillIds:input.skill_ids,executionMode:nextMode});setExecutionMode(nextMode);setSelectedInput(null);}
    catch(error){if(!workspace.handleLost(error))setRetryError('不确定成了没有，再点一次');}
    finally{retryBusy.current=false;setRetrying(false);}
  };
  // 调整意见按计划保存：会话底部和预览窗口写的是同一份
  const [planNote,setPlanNote]=useState<{run:string;text:string}|null>(null);
  const confirmPlan=(run:string)=>({busy:retrying||changing||draft.unknown,text:planNote?.run===run?planNote.text:'',onText:(text:string)=>setPlanNote({run,text}),
    onExecute:()=>{follow.current=true;void continueRun();},onRevise:(text:string)=>{follow.current=true;void draft.submit(accepted=>{if(!accepted.steerRun)setSelectedInput(null);},text,'plan');}});
  const plans=useMemo(()=>planMarks(messages),[messages]);
  const planView=(run:string|null|undefined,text:string|null|undefined):PlanView|undefined=>{
    if(!run||!text)return;
    const mark=plans.marks.get(run),current=run===planRun;
    return {text,version:mark?.version??plans.next,state:current?'待确认':mark?.state??null,download:`/api/conversations/${conversationId}/executions/${run}/plan?actor=${ownerId}`,
      confirm:current?{...confirmPlan(run),onExecute:()=>latest.current.confirmPlan(run).onExecute(),onRevise:value=>latest.current.confirmPlan(run).onRevise(value)}:undefined};
  };
  // 消息只在自己的内容变化时重画，里面的操作统一从这里取最新的一份
  const actions={workspace,replyAction,acceptReply,askFollowUp,confirmPlan,setHanding,onOpenConversation,onAccessLost,onOpenSource,selection:modelSelection.selection};
  const latest=useRef(actions);latest.current=actions;
  const [steady]=useState(()=>({
    openable:(id:string)=>latest.current.workspace.conversations.some(row=>row.id===id&&!row.archived),
    openChat:(id:string)=>latest.current.onOpenConversation(id),
    lost:(error:unknown)=>latest.current.workspace.handleLost(error),accessLost:()=>latest.current.onAccessLost(),
    source:(scope:import('../types').WorkbenchId)=>latest.current.onOpenSource?.(scope),followUp:(value:string)=>latest.current.askFollowUp(value),
  }));
  const messageDeps=[card,messages,mode,tasksEnabled,readonly,messagesState,changing,conversationId,conversationTitle,grantKey,inputAllowed,latestInput?.id,canFollowUp,replyBusy,acceptBusy,task,ownerId,access.library,planRun,execution.active,Boolean(onOpenSource)];
  const reloadExecution=<button type="button" onClick={execution.reconcile}>再看一次</button>;
  const context=execution.run?.context_usage;
  const usedPercent=context&&context.window_tokens>0?Math.min(100,Math.max(0,Math.round(context.used_tokens/context.window_tokens*1000)/10)):0;
  const draftLocked=changing||readonly||draft.unknown||looking;
  const inlineMode=view==='existing'&&mode==='工作';
  const goalStatus=eligible&&execution.run?.goal?execution.run.question?'待补充信息':({active:'进行中',complete:'已完成',paused:'已暂停',blocked:'等待处理',budgetLimited:'已达用量上限',usageLimited:'已达用量上限'} as Record<string,string>)[execution.run.goal.status]??'已停止':'';
  // 标签同时是下一条消息的模式；开始写新内容后，不再挂上一个目标的状态。
  const goalLabel=executionMode==='goal'&&goalStatus&&(execution.active||!draft.value)?`目标 · ${goalStatus}`:modeName;
  const modeTag=executionMode!=='default'&&<RemovableTag label={inlineMode?goalLabel:modeName} action={`关闭${modeLabel}`} disabled={draftLocked}
    icon={executionMode==='goal'?<Target size={18}/>:<List size={18}/>} onRemove={()=>setExecutionMode('default')}
    description={inlineMode?undefined:executionMode==='plan'?'先制定计划，确认后再执行':'围绕目标持续推进，可随时停止'}/>;
  const maxLength=steering?4000:10000-(pageAnswer?.context?pageAnswer.context.length+8:0);
  function editText(value:string){
    setDraftValue(value);
    if(savedDraft)savedDraft.draft=value;
    if(skillError)setSkillError('');
  }
  function pickSkill(skill:PickedSkill){
    setSkillPicker(false);
    if(draftLocked||!access.skills||!takesWork)return;
    if(!skills.some(row=>row.id===skill.id)){
      if(skills.length>=20){setSkillError('一次最多选 20 个技能。');return;}
      setSkills([...skills,{id:skill.id,title:skill.title}]);
    }
    if(!phone)requestAnimationFrame(focusInput);
  }
  // 点建议：把完整的一句放进输入框，看得到、能改，再自己发送。自己写过字就接在后面，上一条没改过的建议整段换掉。
  function insertPrompt(item:PresetPrompt){
    if(draftLocked||readonly)return;
    const mine=draft.value.trim()&&draft.value!==presetText.current?draft.value.trimEnd()+'\n':'';
    if((mine+item.prompt).length>maxLength)return;
    presetText.current=item.prompt;editText(mine+item.prompt);requestAnimationFrame(focusInput);
  }
  const skillTags=(draft.outgoing?[]:skills).map(skill=><RemovableTag key={skill.id} label={skill.title} action={`不用${skill.title}`} icon={<PluginIcon name={skill.title} size={22}/>} disabled={draftLocked} onRemove={()=>setSkills(rows=>rows.filter(row=>row.id!==skill.id))}/>);
  const openSkills=()=>{setSkillError('');setSkillPicker(true);};
  const workChanged=()=>{refreshWorks();void loadNotices();void workspace.reload().catch(()=>{});};
  const openWork=(work:{conversation_id:string})=>onOpenConversation(work.conversation_id);
  const composer=<Composer place={card?'page':welcome&&!projectPage?'home':'chat'} placeholder={card?'再问一句':projectPage&&welcome?phone?'问，或交代一件事':`在「${projectPage.project.title}」里问，或交代一件事`:welcome?'有什么想问的，或要做的':'继续问'} steering={steering&&!draft.unknown} tags={modeTag||skillTags.length?<>{modeTag}{skillTags}</>:undefined} maxLength={maxLength} quote={quote||undefined} onUnquote={()=>setQuoting(null)} files={files.chips||undefined} fileControl={files.control(draftLocked,takesWork?{mode:executionMode,onMode:value=>setExecutionMode(current=>current===value?'default':value),project:skillProject,onSkill:access.skills?pickSkill:undefined,onAllSkills:openSkills,connectors:access.mcp,onManage:onPlugins}:undefined)} modelControl={modelSelection.control(changing||readonly)}
    readOnly={readonly} value={draft.value} onChange={editText} onSubmit={()=>void submit()} onStop={execution.active?execution.stop:undefined} stopDisabled={draft.busy||execution.busy||!execution.confirmed||Boolean(execution.run?.stop_requested)} saving={readonly||projectAssociation.busy||changing} busy={looking||draft.busy||execution.busy} disabled={disabled||draft.unknown} />;
  const handCard=wecomAsk?<Suspense fallback={null}><WecomAskCard key={wecomAsk.turn} ask={wecomAsk.ask} text={wecomAsk.text} me={user} onLead={lead=>setWecomAsk(old=>old&&old.lead!==lead?{...old,lead}:old)} onChange={ask=>setWecomAsk(old=>old&&{...old,ask,turn:old.turn+1})} onTodo={arranges?item=>{setArranging({text:wecomAsk.text,items:[item]});setWecomAsk(null);}:undefined} onAsk={()=>{setWecomAsk(null);send();}}
    onCancel={keep=>{setWecomAsk(null);if(!keep)editText('');requestAnimationFrame(focusInput);}} onDone={()=>{setWecomAsk(null);editText('');}}/></Suspense>:plan?<Suspense fallback={null}><ArrangeCard onLead={lead=>setArranging(old=>old&&old.lead!==lead?{...old,lead}:old)} items={plan.items} text={plan.text} me={user} ai={tasksEnabled} selection={modelSelection.selection} onDone={()=>{setArranging(null);editText('');}} onAsk={()=>{setArranging(null);send();}} onCancel={started=>{setArranging(null);if(started)editText('');requestAnimationFrame(focusInput);}} onMore={work=>{setArranging(null);editText('');onArrangeMore?.(work);}}/></Suspense>:handoff&&<Suspense fallback={null}><HandOff key={binding} draft={handoff.draft} chat={view==='existing'?conversationId:null} owner={ownerId} projects={projects} projectId={projectId}
    onStart={startWork} onAsk={handoff.composed&&mode==='聊天'&&executionMode==='default'&&!skills.length?()=>{setHanding(null);send();}:undefined} onCancel={()=>{setHanding(null);requestAnimationFrame(focusInput);}} onLost={workspace.handleTaskLost}/></Suspense>;
  // 把文件拖到聊天界面，松开即添加到输入框并开始上传
  const pageFiles=useRef<((files:File[])=>void)|null>(null),offerDrop=useCallback((take:((files:File[])=>void)|null)=>{pageFiles.current=take;},[]);
  const toPage=(event:DragEvent<HTMLElement>)=>!!pageFiles.current&&!(event.target as Element).closest('.composer');
  const acceptsDrop=(event:DragEvent<HTMLElement>)=>access.library&&!readonly&&!draftLocked&&event.dataTransfer.types.includes('Files');
  const dropHandlers={
    onDragEnter:(event:DragEvent<HTMLElement>)=>{if(!acceptsDrop(event))return;event.preventDefault();dragDepth.current++;setDropping(toPage(event)?place?.team_id?'放进项目资料，项目里的人都能看':'放进项目资料':pageFiles.current?'放进输入框，只给这次聊天用':'松开就放进来');},
    onDragOver:(event:DragEvent<HTMLElement>)=>{if(!acceptsDrop(event))return;event.preventDefault();event.dataTransfer.dropEffect='copy';},
    onDragLeave:()=>{dragDepth.current=Math.max(0,dragDepth.current-1);if(!dragDepth.current)setDropping('');},
    onDrop:(event:DragEvent<HTMLElement>)=>{dragDepth.current=0;setDropping('');if(!acceptsDrop(event))return;event.preventDefault();
      if(toPage(event)){const items=[...event.dataTransfer.items].map(item=>({folder:item.webkitGetAsEntry?.()?.isDirectory,file:item.getAsFile()})),chosen=items.flatMap(item=>item.file&&!item.folder?[item.file]:[]);if(chosen.length<items.length)toast('文件夹放不进来，压缩成 zip 再拖',{tone:'error'});if(chosen.length)pageFiles.current!(chosen);return;}
      files.dropFiles(event.dataTransfer.items);},
    // 从表格里复制的内容同时带着文字和图，那时照常贴文字
    onPaste:(event:ClipboardEvent<HTMLElement>)=>{const list=[...event.clipboardData.files];if(!list.length||event.defaultPrevented||!access.library||readonly||draftLocked||event.clipboardData.types.includes('text/plain')||!(event.target as Element).closest('.composer'))return;event.preventDefault();files.pasteFiles(list);},
  };
  const workRows=(index:number)=>workSpots.get(index)?.map(({work,line})=>{
    const first=line||!workSpots.get(index)!.some(spot=>spot.line&&spot.work===work)&&![...workSpots.values()].flat().some(spot=>spot.line&&spot.work===work);
    return <Suspense key={work.conversation_id+(line?'/line':'')} fallback={null}>{first&&<div className="conversation-entry conversation-entry--user"><Said>{work.task.objective}</Said></div>}
      <WorkCard work={work} line={line} owner={ownerId} selection={modelSelection.selection} library={access.library} onChange={workChanged} onOpen={openWork} onLost={workspace.handleTaskLost}/></Suspense>;
  });
  const place=projects.find(row=>row.id===projectId);
  return <TeamDrop.Provider value={offerDrop}><TeamShare.Provider value={place?.team_id?{id:place.team_id,title:place.title}:null}><main ref={panel} {...dropHandlers} className="app-main conversation-screen" onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented&&(card||answerView==='side')&&!document.querySelector('dialog[open],[popover]:popover-open')){event.preventDefault();pageAnswer!.close();}}}>
    {!card&&(!welcome||phone||answerView)&&<TopBar {...chrome} action={<>{answerView==='side'&&<><button className="icon-button" type="button" aria-label="占满一屏" data-tooltip="占满一屏" onClick={pageAnswer!.expand}><Maximize size={22}/></button><button className="icon-button" type="button" aria-label="收起聊天" data-tooltip="收起" onClick={pageAnswer!.close}><X size={22}/></button></>}{phone&&(view==='existing'||projectPage)&&onNewChat&&<button className="icon-button header-new-chat" type="button" aria-label="新聊天" onClick={onNewChat}><Pencil size={22}/></button>}</>} leading={origin&&mode==='工作'?<button className="icon-button" aria-label="回到那段聊天" data-tooltip="回到那段聊天" onClick={()=>onOpenConversation(origin)}><ChevronLeft size={18}/></button>:answerView==='full'?<button className="page-answer__back" type="button" aria-label={`回到${pageAnswer!.page}`} onClick={pageAnswer!.back}><ChevronLeft size={18}/><span>{pageAnswer!.page}</span></button>:undefined} title={welcome?'':view==='new'?'新聊天':conversationTitle} titleSwitch={answerView!=='side'&&view==='existing'&&conversationId&&!readonly&&onConversation?<ThreadTitle key={conversationId} title={conversationTitle} pinned={pinned} projects={picks} projectId={projectId} locked={projectAssociation.busy||changing} onChange={onConversation} onNewProject={()=>onNewProject?.()}
        facts={(anchor,close)=><Suspense fallback={null}><ChatFacts anchor={anchor} onClose={close} sourceCache={sourceCache} messages={messages} ready={messagesState==='ready'} scopes={inspector?.scopes??[]} mcp={access.mcp} task={mode==='工作'?task:null} project={projectTitle} context={context} percent={usedPercent} conversation={conversationId} owner={ownerId}/></Suspense>}/>:undefined}
      tabs={null}/>}
    {mode==='工作'&&(Boolean(task&&task.project_id!==projectId)||tasks.length>1)&&<div className="ai-conversation-source">
      {task&&task.project_id!==projectId&&<span>这件任务在：{frozenTitle??'未关联项目'} · {taskLabel(task)}</span>}
      {tasks.length>1&&<WorkbenchOptionMenu label="选择继续任务" value={task?.id??''} options={tasks.map(row=>({value:row.id,label:taskTitle(row),disabled:changing}))} onSelect={onTaskChange}/>}
    </div>}
    {projectAssociation.error&&<p className="thread-note thread-note--top" role="alert"><span>{projectAssociation.error}</span><button type="button" onClick={projectAssociation.retry}>再试一次</button></p>}
    {readonly&&<p className="thread-note thread-note--top">这是以前留下的聊天，只能看</p>}
    {mode==='工作'&&!tasksEnabled&&<p className="thread-note thread-note--top">AI 工作暂时用不了，可以新开一个聊天</p>}
    {tasks.length>1&&!task&&mode==='工作'&&<p className="thread-note thread-note--top">这里有几件事，先选接着做哪一件</p>}
    {!card&&<ComposerMove place={phone?'phone':welcome&&!projectPage?'home':'talk'}/>}
    {welcome&&projectPage?<section className="work-thread"><div className="work-thread__messages" tabIndex={0} aria-label={projectPage.project.title}><div className="thread-content"><Suspense fallback={null}><ProjectPage key={projectPage.project.id} {...projectPage} teamwork={projectPage.teamwork&&{...projectPage.teamwork,onEdit:setProjectAsk}}/></Suspense>{submitIssue}</div></div>{projectAsk?<Suspense fallback={null}><div className="project-page__edit"><ProjectCard ask={projectAsk} me={user} onClose={()=>setProjectAsk(null)}/></div></Suspense>:handCard||composer}</section>:welcome?<section className="new-conversation-empty">
      <div className="new-conversation-empty__content"><HomeGreeting user={user} buddy={companion?buddySays:null} projectTitle={projectTitle||undefined} steps={looking?lookingSteps(draft.value):undefined} ready={wecomAsk?wecomAsk.lead??'正在看企业微信':plan?plan.lead??(plan.items.length>1?`排好了 ${plan.items.length} 件`:'整理好了，看一眼就可以安排'):handoff?handoff.draft.sorted?.questions.length?`整理好了，有 ${handoff.draft.sorted.questions.length} 处想和你确认`:'整理好了，看一眼就可以开始':undefined}/>
        {companion&&<Buddy who={companion} nickname={user.nickname??''} owner={ownerId} draft={draft.value} arranges={arranges} away={away} show={!handCard&&!looking&&!draft.outgoing} onSay={setBuddySays}/>}</div>
      <div className="new-conversation-empty__input">{handCard||composer}<div className="new-conversation-empty__below">{submitIssue}{!handCard&&!phone&&onNotice&&<Bell place="home" onGo={onNotice}/>}{!handCard&&!project&&<HomePrompts owner={ownerId} onJust={onJust} scopes={inspector?.scopes??[]} mcp={access.mcp} disabled={draftLocked||!!draft.outgoing} onSelect={insertPrompt}/>}</div></div></section>:
      <>
        {!card&&<ConversationMap key={conversationId} inputs={inputs} current={visibleInput} onJump={id=>{follow.current=false;if(unseen)flushSync(()=>setTail({id:conversationId,count:Infinity}));document.getElementById(`message-${id}`)?.scrollIntoView({block:'start',behavior:scrollBehavior()});}}/>}
      <section className="work-thread">
        <div className="page-answer__card">
        {card&&<header>你问：{said??(latestInput?messageText(latestInput):asked.current?.text)}</header>}
        <div className="work-thread__messages" ref={scroller} tabIndex={0} aria-label="对话内容" onClickCapture={event=>{
          if((event.target as Element).closest('summary')) follow.current=false;
        }} onScroll={event=>{const node=event.currentTarget;updateScroll(node,true);const visible=[...inputs].reverse().find(row=>(document.getElementById(`message-${row.id}`)?.offsetTop??Infinity)<=node.scrollTop+80);setVisibleInput(visible?.id??inputs[0]?.id??null);}}>
        <div className="thread-content">
        {messagesState==='loading'&&!messages.length&&<p className="thinking" role="status">正在打开</p>}
        {messagesState==='error'&&<Blank icon={<MessageCircle size={24}/>} title="聊天没有读出来" action={<button type="button" onClick={()=>void workspace.readMessages().catch(()=>{})}>再试</button>}>内容都还在，网络可能断了一下</Blank>}
        {!card&&onConversation&&(project||answerView)&&<div className="thread-project"><ProjectPill value={projectId} disabled={changing||readonly||projectAssociation.busy} onNew={onNewProject}
          projects={picks.map(row=>({...row,group:row.team_id?'团队项目':'我的项目'}))} onChange={id=>void onConversation({project_id:id}).catch(()=>toast('没有改成，再试一次',{tone:'error'}))}/></div>}
        {!card&&messagesState==='ready'&&!messages.length&&!said&&!works.length&&<Blank icon={<MessageCircle size={24}/>} title="还没有聊过">在下面问一句就行</Blank>}
        {workRows(-1)}
        {messages.map((message,index)=>{
          // 卡片里只放最后问的这一句，前面的在聊天里看
          if(index<unseen||card&&latestInput&&index<messages.indexOf(latestInput))return null;
          const currentInput=message.id===input?.id,live=currentInput||message.id===liveAnchor;
          // 计划的调整意见和按钮状态只影响待确认的那一版
          const confirming=planRun!==null&&(message.run_id===planRun||live);
          return <Fragment key={message.id}><Steady deps={[...messageDeps,wecomActions,message,currentInput,live&&message.id===liveAnchor,live?execution.run:null,...(confirming?[planNote,retrying,draft.unknown]:[])]} render={()=>{
          const assistant=message.role==='assistant';
          const source=assistant&&message.mode==='chat'&&mode==='聊天'&&tasksEnabled&&!readonly&&messagesState==='ready'
            ? (message.run_id?inputs.find(row=>row.execution_run_id===message.run_id):messages.slice(0,index).reverse().find(row=>row.role==='user')):undefined;
          const makeDoc=source&&(!source.execution_status||source.execution_status==='completed')?()=>{
            const history=messages.slice(0,index+1).filter(row=>row.role==='user'||row.role==='assistant');
            latest.current.setHanding({composed:false,draft:{text:'把上面聊定的内容写成一份文档。',sorted:{kind:'work',title:`${Array.from(conversationTitle).slice(0,10).join('')}文档`,questions:[],items:[]},answer:message.id,messages:history.length,notes:[]}});
          }:undefined;
          // 聊天回复才有：重新生成只在最后一条回复上，新开会话每条都有
          const replyActions=assistant&&message.mode==='chat'&&mode==='聊天'&&!readonly&&messagesState==='ready'&&!changing&&Boolean(conversationId);
          const regenerate=replyActions&&index===messages.length-1&&message.run_id&&inputAllowed?()=>void latest.current.replyAction(()=>latest.current.workspace.regenerate(conversationId!,message.id,latest.current.selection),'没有重新写，过一会儿再试'):undefined;
          const branch=replyActions?()=>void latest.current.replyAction(async()=>{const created=await latest.current.workspace.branch(conversationId!,message.id);toast('已新开一段，原来的没有变');latest.current.onOpenConversation(created.id);},'没有开成新聊天，过一会儿再试'):undefined;
          // 图表回复可以生成图片，标题用对应的提问
          const askedRow=assistant&&message.content.includes('```visual')?messages.slice(0,index).reverse().find(row=>row.role==='user'):undefined;
          const pictured=askedRow&&messageText(askedRow);
          // 用户提问：从这里新开会话时，这句放进新会话的输入框；修改只对最后一条提问开放
          const askedActions=!assistant&&message.role==='user'&&!message.run_id&&message.mode==='chat'&&mode==='聊天'&&!readonly&&messagesState==='ready'&&!changing&&Boolean(conversationId);
          const asked=messageText(message);
          const forkAsked=askedActions?()=>void latest.current.replyAction(async()=>{const created=await latest.current.workspace.branch(conversationId!,message.id);const said=splitQuote(asked);forkedTo.current=created.id;if(said.quote)setQuoting({conversation:created.id,text:said.quote});latest.current.onOpenConversation(created.id,said.text);},'没有开成新聊天，过一会儿再试'):undefined;
          const editAsked=askedActions&&message.id===latestInput?.id&&inputAllowed?(text:string)=>latest.current.replyAction(()=>latest.current.workspace.edit(conversationId!,message.id,message.content.slice(0,message.content.length-asked.length)+text,latest.current.selection),'修改没有成功，原来的内容还在。'):undefined;
          // 会话内验收：本人的待验收任务，且这条回复正是最新一次运行
          const reviewable=assistant&&mode==='工作'&&tasksEnabled&&!readonly&&messagesState==='ready'&&!!task&&!!message.run_id&&message.run_id===task.latest_run&&(!message.task_id||message.task_id===task.id)&&!execution.active;
          const review=reviewable&&task&&!task.plan_ready&&(task.status==='review'||task.status==='completed')?{done:task.status==='completed',busy:acceptBusy,onAccept:()=>void latest.current.acceptReply(task,message.run_id!)}:undefined;
          const runId=assistant?message.run_id:currentInput?execution.run?.id:message.execution_run_id;
          // 写入记忆的提示固定跟在过程后面：回复生成中和完成后是同一处，展开和撤销不会丢
          const answer=assistant||!runId?undefined:messages.find(row=>row.role==='assistant'&&row.run_id===runId),live=!assistant&&runId&&currentInput?execution.run:null;
          const memories=assistant?message.memories:answer?undefined:live?.memories;
          const terminal=assistant||(currentInput?execution.run?.phase==='ended':Boolean(message.execution_ended_at));
          // 记住了什么：写完以后在回答和按钮之间，还在写的时候跟在过程后面
          const remembered=!!memories?.length&&<Suspense fallback={null}><MemoryUpdates items={memories} owner={ownerId} readonly={readonly} onAccessLost={steady.accessLost}/></Suspense>;
          const artifacts=access.library&&runId&&terminal&&<FileVersions key={`${ownerId}/${runId}/artifacts`} owner={ownerId} runId={runId} terminal onAccessLost={steady.lost}/>;
          const attachments=access.library&&Boolean(message.file_ids?.length)&&<FileVersions key={`${ownerId}/${message.id}/files`} owner={ownerId} ids={message.file_ids} onAccessLost={steady.lost}/>;
          const wecom=assistant&&!!message.run_id&&wecomActions.filter(item=>item.run_id===message.run_id).map(item=><Suspense key={item.id} fallback={null}><WecomCard item={item} owner={ownerId} readonly={readonly} onChange={changeAction}/></Suspense>);
          return <div className={`conversation-entry conversation-entry--${assistant?'assistant':'user'}`} id={`message-${message.id}`}>
          {assistant?<><div className="chat-turn chat-turn--assistant" data-mode={message.mode}><Suspense fallback={<p>{loadingText(message.content)}</p>}><MessageBody content={message.content} plan={planView(message.run_id,message.plan)} onFollowUp={canFollowUp&&index===messages.length-1?steady.followUp:undefined} answer={messages[index+1]?.role==='user'?messages[index+1].content:undefined} onMakeDoc={makeDoc} review={review} onRegenerate={regenerate} onBranch={branch} actionBusy={replyBusy} messageId={!readonly?message.id:undefined} rating={message.answer_rating} evidence={message.business_evidence} chats={message.chats} openable={steady.openable} onOpenChat={steady.openChat} onAccessLost={steady.accessLost} onOpenSource={onOpenSource&&steady.source} question={pictured} sentAt={message.created_at}>{artifacts}{remembered}</MessageBody></Suspense></div>{wecom}{attachments}</>
            :!card&&<UserMessage text={asked} sentAt={message.created_at} busy={replyBusy} onFork={forkAsked} onEdit={editAsked}>{attachments}</UserMessage>}
        {message.role==='user'&&((currentInput&&execution.run)||message.execution_status)&&!readonly&&<RunActivity ownerId={ownerId} key={`${ownerId}/${message.id}`} message={message} liveRun={currentInput?execution.run:null} onAccessLost={steady.accessLost}/>}
          {!assistant&&remembered}
          {message.id===liveAnchor&&execution.run?.output&&!messages.some(row=>row.role==='assistant'&&row.run_id===execution.run?.id)&&<div className="chat-turn chat-turn--assistant" data-mode={message.mode}><Suspense fallback={<p>{loadingText(execution.run.output)}</p>}><MessageBody content={execution.run.output} plan={planView(execution.run.id,execution.run.plan)} pending={execution.active}>{artifacts}</MessageBody></Suspense></div>}
          {message.role==='user'&&!messages.some(row=>row.role==='assistant'&&row.run_id===runId)&&!(currentInput&&execution.run?.output)&&artifacts}
        </div>;}}/>{workRows(index)}</Fragment>;})}
        {!card&&!projectId&&!readonly&&!changing&&!execution.active&&!pendingLabel&&onConversation&&conversationId&&messages.length>2&&about&&<FileInto key={conversationId} chat={conversationId} project={about} onChange={onConversation}/>}
        {goalStatus&&<p className="sr-only" role="status">目标：{goalStatus}</p>}
        {!pendingLabel&&eligible&&(!hasReply||execution.run||execution.confirmed)&&<div className={`ai-run-state conversation-state${!execution.run&&execution.confirmed&&!changing&&messagesState==='ready'&&!(execution.ready&&inputAllowed&&!failed)?' thread-note':' sr-only'}`} aria-live="polite">
          <span>{execution.run?.phase==='ended'?taskStatusLabel(execution.run.status):execution.active?execution.run?.stop_requested?'正在停止回复…':execution.run?.output?'正在回复…':'正在准备回复…':execution.confirmed?execution.ready?'这句话还没有回答':execution.availability:'正在读取回复状态…'}</span>
          {!execution.run&&execution.confirmed&&!changing&&messagesState==='ready'&&!execution.ready&&!execution.error&&reloadExecution}
        </div>}
        {eligible&&execution.confirmed&&!changing&&inputs.length>1&&((!execution.run&&execution.ready)||selectedInput!==null)&&<WorkbenchOptionMenu label="选先做哪一句" value={input?.id??''} options={inputs.map(row=>({value:row.id,label:messageText(row),disabled:changing}))} onSelect={setSelectedInput}/>}
        {execution.run?.phase==='ended'&&execution.run.status!=='completed'&&<p className="thread-note" role="status"><span>{(execution.run.stop_reason==='output_limit'?'写得太长，先停在这里':execution.run.status==='stopped'?'停下了':'没有写完')+(execution.run.output?'，写好的部分都留着':'，你的话还在')}</span>
          {failed?inputAllowed&&eligible&&execution.confirmed&&<button type="button" disabled={changing} onClick={()=>void retry()}>{retrying?'正在重试…':'重试'}</button>:canFollowUp&&<button type="button" onClick={()=>askFollowUp('接着写')}>接着写</button>}</p>}
        {inputAllowed&&eligible&&execution.confirmed&&!failed&&!execution.run&&execution.ready&&!changing&&<p className="thread-note" role="status"><span>这句话还没有回答</span><button type="button" onClick={execution.start}>重试</button></p>}
        {!card&&said&&<div className="conversation-entry conversation-entry--user" aria-label={pendingLabel?'正在发送':'没有发出去'}><Said>{said}</Said></div>}
        {question&&execution.run&&<Suspense fallback={null}><ExecutionQuestion key={question.id} run={execution.run} owner={ownerId} onAnswered={execution.reconcile} onAccessLost={workspace.handleLost}/></Suspense>}
        {pendingLabel&&<p className="thinking" role="status">{pendingLabel}</p>}
        {retryError&&<p className="conversation-state" role="alert">{retryError}</p>}
        {execution.line!=="on"&&eligible?<p className="thread-note" role="status"><span>{execution.line==="off"?"网断了，连上会自己接着写":"连上了，内容已经补齐"}</span></p>:execution.error&&<p className="thread-note" role="alert"><span>{execution.error}</span>{reloadExecution}</p>}
        {workspace.startIssue&&!execution.active&&!execution.run&&<p className="thread-note" role="alert"><span>{workspace.startIssue}</span>{reloadExecution}</p>}
        {submitIssue}
        </div>
      </div>
      {card&&<footer><button type="button" onClick={pageAnswer!.close}>收起</button><button type="button" disabled={view==='new'} onClick={pageAnswer!.open}>去提问</button></footer>}
        </div>
      <div className="thread-jump"><button type="button" data-text={Boolean(missed)||undefined} aria-label={missed.split(':')[1]||'回到最新'} onClick={()=>{
        const node=scroller.current!,box=node.getBoundingClientRect(),wait=missed&&waiting(node).find(one=>{const at=one.getBoundingClientRect();return at.bottom<box.top+42||at.top>box.bottom-46;});
        if(wait){wait.scrollIntoView({block:'center',behavior:scrollBehavior()});return;}
        node.focus({preventScroll:true});
        node.scrollTo({top:node.scrollHeight,behavior:scrollBehavior()});
      }}>{missed.split(':')[1]}{missed.startsWith('up')?<ChevronUp size={18}/>:<ChevronDown size={18}/>}</button></div>
        {pausedGoal&&<p className="thread-note"><span>目标{goalStatus}</span><button type="button" disabled={retrying||changing||draft.unknown} onClick={()=>void continueRun()}>接着做</button></p>}
        {handCard||composer}</section></>}
    {skillError&&<p className="conversation-state" role="alert">{skillError}</p>}
    {access.skills&&skillPicker&&<Suspense fallback={null}><SkillPick owner={ownerId} projectId={skillProject} onClose={()=>setSkillPicker(false)} onPick={pickSkill}/></Suspense>}
    {files.panel}
    {view==='existing'&&conversationId&&!readonly&&messages.length>0&&<Suspense fallback={null}><SelectionBar
      canAsk={id=>mode==='聊天'&&messagesState==='ready'&&!changing&&messages.some(row=>row.id===id&&row.mode==='chat')}
      onAsk={(id,text)=>void replyAction(async()=>{const created=await workspace.branch(conversationId,id);forkedTo.current=created.id;setQuoting({conversation:created.id,text});onOpenConversation(created.id);},'没有开成，过一会儿再试')}
      onQuote={text=>{if(draftLocked)return;setQuoting({conversation:conversationId,text});requestAnimationFrame(focusInput);}}/></Suspense>}
    {dropping&&<DropHere to={dropping}/>}
    {draft.confirmation}
  </main></TeamShare.Provider></TeamDrop.Provider>;
}
