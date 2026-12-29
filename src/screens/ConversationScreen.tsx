import {createPortal} from 'react-dom';
import {lessMotion} from '../motion';
import {SessionStatus,ProjectDetails,ProjectControl,useConnections,connectionAlert,type WorkInspectorControls} from '../chat/WorkInspector';
import {useAnswerSourceCache} from '../chat/useAnswerSourceCache';
import {useReplyContext} from '../chat/useHandoff';
import {ReplySource} from '../chat/ReplySource';
import {ModuleAccess} from '../moduleAccess';
import {loadingText,messageText} from '../chat/messagePresentation';
import {lazy,Suspense,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type DragEvent} from 'react';
import {useSheetMode} from '../components/sheet';
import {ArrowLeft,ArrowUp,Files,SquarePen,Puzzle,Lightbulb,LoaderCircle,MessageCircle,Quote,RotateCw,Target,Upload,X} from 'lucide-react';
import {createClientId} from '../clientId';
import {Composer,RemovableTag} from '../components/Composer';
import type {DraftSelection,InlineFileAction,InlineSkillRef} from '../components/SkillTextField';
import {SegmentedControl} from '../components/SegmentedControl';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {TopBar,type ScreenChromeProps} from '../components/TopBar';
import {useConversationExecution} from '../chat/useConversationExecution';
import {useMessageDraft} from '../chat/useMessageDraft';
import {WorkbenchChatHeader,WorkbenchChatWelcome,workbenchPlaceholder,type WorkbenchChatContext} from '../chat/WorkbenchChat';
import type {useChatWorkspace} from '../chat/useChatWorkspace';
import type {ConversationView,Project,TaskItem} from '../types';
import {taskLabel,taskStatusLabel,taskTitle} from '../taskPresentation';
import type {PlanView} from '../chat/PlanCard';
import {EXECUTE_PLAN,planMarks} from '../chat/plans';
import {Said,UserMessage} from '../chat/UserMessage';
import {splitQuote,withQuote} from '../chat/quoted';
import {Steady} from '../chat/Steady';
import {onDemand} from '../components/onDemand';
import {ExecutionQuestion,MemoryUpdates,PastChats,PlanConfirm,preloadParts,SelectionBar} from '../chat/onDemand';
import {RunActivity} from '../chat/RunActivity';
import {useModelSelection} from '../chat/ModelSelection';
import {FileVersions,useWorkspaceFiles,type FileVersion} from '../chat/WorkspaceFiles';

import FileLibrary from '../chat/FileLibrary';
import type {Skill} from '../chat/Skills';
import '../chat/skills.css';
import MessageBody,{preloadReply} from '../chat/LazyMessageBody';
import {ConversationMap} from '../chat/ConversationMap';
import HomePrompts,{type PresetPrompt,HomeGreeting} from '../chat/HomePrompts';
import {acceptTask,fetchJson,workspaceHeaders} from '../api';
import {toast} from '../components/Toaster';
const loadSkills=()=>import('../chat/Skills');
const Skills=onDemand(()=>loadSkills().then(module=>module.default),<WorkbenchLoading title="正在读取插件…"/>);
const SkillPicker=lazy(()=>loadSkills().then(module=>({default:module.SkillPicker})));
const scrollBehavior=()=>lessMotion()?'instant':'smooth';
const contextTokens=(value:number)=>`${Number((value/1000).toPrecision(3))}K`;

// 发送前把预设提示词胶囊换成完整提示词；附件胶囊只是占位，文件随 file_ids 发送，从正文去掉
function expandPrompts(value:string,refs:InlineSkillRef[]){
  for(const ref of refs.filter(row=>row.prompt!==undefined||row.file).sort((a,b)=>b.start-a.start))value=value.slice(0,ref.start)+(ref.file?'':ref.prompt)+value.slice(ref.start+ref.title.length);
  return value.replace(/[ \t]{2,}/g,' ');
}
const fileRefId=(entry:string)=>'file:'+entry;
export type ReplyDraft={answer:string;conversation:string;title:string;value:string;access:string;count:number;long:boolean};
export function ConversationScreen({onNewChat,onOpenConversation,inspector,savedDraft,replyDraft,onNewReplyWork,onDropReply,onReturnToChat,admin=false,grantKey,onOpenSource,workbenchChat,view,conversationId,conversationTitle,mode,onModeChange,onEntryMode,projects,projectId,onProjectChange,ownerId,workspace,task,tasks,tasksEnabled,onTaskChange,onAccessLost,skillsOpen,creationSkill,onCreateSkill,onCreationConsumed,fileLibraryOpen,libraryFiles,onLibraryFilesConsumed,onLibraryNew,...chrome}: ScreenChromeProps & {
  inspector?:WorkInspectorControls;
  onNewChat?:()=>void;
  admin?:boolean;grantKey:string;
  replyDraft:ReplyDraft|null;onNewReplyWork:(seed:ReplyDraft)=>void;onDropReply:()=>void;onReturnToChat:(value:string,otherChanges:boolean)=>void;
  onOpenSource?:(scope:import('../types').WorkbenchId)=>void;
  savedDraft?:{draft:string};workbenchChat?:WorkbenchChatContext;
  fileLibraryOpen:boolean;
  skillsOpen?:boolean;creationSkill:import('../chat/Skills').Skill|null;onCreateSkill:(skill:import('../chat/Skills').Skill)=>void;onCreationConsumed:()=>void;
  onOpenConversation:(id:string,draft?:string)=>void;
  libraryFiles:FileVersion[]|null;onLibraryFilesConsumed:()=>void;onLibraryNew:(files:FileVersion[],mode:'聊天'|'工作')=>Promise<void>;
  view:ConversationView;conversationId:string|null;conversationTitle:string;mode:'聊天'|'工作';onModeChange:(mode:'聊天'|'工作')=>void;onEntryMode:(mode:'聊天'|'工作')=>void;
  projects:Project[];projectId:string|null;onProjectChange:(id:string|null)=>void;ownerId:string;
  workspace:ReturnType<typeof useChatWorkspace>;task:TaskItem|null;tasks:TaskItem[];tasksEnabled:boolean;onTaskChange:(id:string)=>void;onAccessLost:()=>void;
}) {
  const access=useContext(ModuleAccess);
  const inspectorTab=projectId?inspector?.tab??'会话状态':'会话状态';
  const sourceCache=useAnswerSourceCache(ownerId,conversationId,grantKey,inspector?.scopes,workspace.handleLost);
  const {messagesState,projectAssociation}=workspace;
  useEffect(()=>{if(messagesState!=='ready')return;let cancelPreload:(()=>void)|undefined;const timer=setTimeout(()=>{cancelPreload=preloadReply();preloadParts();},3000);return ()=>{clearTimeout(timer);cancelPreload?.();};},[messagesState]);
  const panel=useRef<HTMLElement>(null);
  const [dropping,setDropping]=useState(false);const dragDepth=useRef(0);const presetText=useRef('');
  const presentation=workbenchChat?.presentation;
  useEffect(()=>{if(presentation&&presentation!=='closed')panel.current?.querySelector<HTMLButtonElement>('header button')?.focus({preventScroll:true});},[presentation]);
  const messages=useMemo(()=>workspace.messages.filter(message=>message.conversation_id===conversationId),[workspace.messages,conversationId]);
  const [skillPicker,setSkillPicker]=useState(false);
  const [skills,setSkills]=useState<InlineSkillRef[]>([]);
  const skillSelection=useRef<DraftSelection>({start:0,end:0});
  const [skillFocus,focusSkill]=useState(0);
  const [skillError,setSkillError]=useState('');
  const [executionMode,setExecutionMode]=useState<import('../types').ExecutionMode>('default');
  const modeName=executionMode==='goal'?'目标':'计划';
  const modeLabel=modeName+'模式';
  useEffect(()=>{if(view==='new'||mode==='聊天')setExecutionMode('default');},[ownerId,conversationId,view,mode,workspace.draftEpoch]);
  const [collapsedQuestion,setCollapsedQuestion]=useState<string|null>(null);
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
  // 与任务面板共用验收接口；失败时重读任务，按最新状态提示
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
        else toast('结果已更新，请查看最新回复后再验收。',{tone:'error'});
      }catch(reread){if(!workspace.handleTaskLost(reread))toast('验收结果未确认，请到任务面板查看。',{tone:'error'});}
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
  const handoffUrl=replyDraft?`/api/conversations/${replyDraft.conversation}/messages/${replyDraft.answer}/work-context`:null;
  const handoff=useReplyContext<{summary:string}>(handoffUrl&&handoffUrl+'/prepare',ownerId,workspace.handleLost,true);
  const preparing=!!handoffUrl&&!handoff.data;
  // 移除来源聊天后沿用原来的草稿标识，已输入的文字和附件不会被清空。
  const droppedReply=useRef('');
  if(replyDraft)droppedReply.current='';
  const binding=`${ownerId}/${view}/${conversationId}/${workspace.draftEpoch}/${replyDraft?.answer??droppedReply.current}`;
  const files=useWorkspaceFiles(binding,ownerId,task?task.project_id:projectId,workspace.handleLost);
  const libraryUpload=useWorkspaceFiles(binding+'/library',ownerId,null,workspace.handleLost,{open:fileLibraryOpen});
  const selectSaved=files.selectSaved;
  useEffect(()=>{if(access.library&&libraryFiles){selectSaved(libraryFiles);onLibraryFilesConsumed();}},[access.library,libraryFiles,selectSaved,onLibraryFilesConsumed]);
  const inputAllowed=(input?.mode!=='work'||tasksEnabled)
    && (!input?.file_ids?.length||access.library) && (!input?.skill_ids?.length||access.skills);
  const steering=eligible&&inputAllowed&&!files.pending&&!files.busy&&!files.ids.length&&!skills.length&&messagesState==='ready'&&execution.confirmed&&!execution.busy
    && execution.run?.status==='running'&&execution.run.phase==='generating'&&!execution.run.stop_requested&&!question;
  // 从回复里选中的一段话，放在输入框上方，随下一个问题一起发
  const [quoting,setQuoting]=useState<{conversation:string;text:string}|null>(null);
  const quote=quoting&&quoting.conversation===conversationId?quoting.text:'';
  const draft=useMessageDraft(binding,{
    sourceAnswer:replyDraft?.answer,steerRun:steering?execution.run?.id:undefined,
    sourceContext:workbenchChat?.label,
    conversationId:view==='existing'?conversationId:null,projectId,mode:mode==='工作'?'work':'chat',taskId:mode==='工作'?task?.id:undefined,selection:modelSelection.selection,fileIds:files.ids,executionMode,skillIds:access.skills&&mode==='工作'?skills.filter(s=>s.prompt===undefined&&!s.file).map(s=>s.id):[]
  },workspace.accept,workspace.handleLost,{dirty:files.dirty||libraryUpload.pending,busy:files.busy||libraryUpload.busy,pending:files.pending||libraryUpload.pending},replyDraft?.value??savedDraft?.draft,value=>quote?withQuote(quote,expandPrompts(value,skills)):expandPrompts(value,skills));
  const outgoing=!readonly&&(mode!=='工作'||tasksEnabled)?draft.outgoing:null;
  const welcome=view==='new'&&!outgoing;
  const startingReply=eligible&&!outgoing&&!hasReply&&!execution.run&&!input?.execution_status&&!execution.error&&!workspace.startIssue&&(draft.busy||!execution.confirmed);
  const pendingLabel=outgoing?'正在发送…':startingReply?'已接收，正在准备回复…':null;
  useEffect(()=>{
    if(replyDraft){const field=panel.current?.querySelector<HTMLTextAreaElement>('.composer textarea');field?.focus();field?.setSelectionRange(field.value.length,field.value.length);}
  },[replyDraft]);
  // 从一条提问新开会话后，光标直接落在带过来的那句话末尾
  const forkedTo=useRef<string|null>(null);
  const focusInput=()=>{
    const field=panel.current?.querySelector<HTMLElement>('.composer textarea,.composer [role=textbox]');field?.focus();
    if(field instanceof HTMLTextAreaElement)field.setSelectionRange(field.value.length,field.value.length);
  };
  useEffect(()=>{
    if(!conversationId||forkedTo.current!==conversationId)return;forkedTo.current=null;focusInput();
  },[conversationId]);
  const setDraftValue=draft.setValue;
  // 附件胶囊和已选文件双向同步：新选的文件插到光标处，文件被移除时去掉正文里的胶囊
  const removingFiles=useRef(new Set<string>());
  const fileEntries=files.entries;
  useLayoutEffect(()=>{
    if(draft.outgoing)return;
    const ids=new Set(fileEntries.map(entry=>fileRefId(entry.id)));
    for(const id of removingFiles.current)if(!ids.has(id))removingFiles.current.delete(id);
    const stale=skills.filter(ref=>ref.file&&!ids.has(ref.id));
    const fresh=fileEntries.filter(entry=>!removingFiles.current.has(fileRefId(entry.id))&&!skills.some(ref=>ref.id===fileRefId(entry.id)));
    if(!stale.length&&!fresh.length)return;
    let value=draft.value,refs=skills;
    for(const ref of [...stale].sort((a,b)=>b.start-a.start)){
      value=value.slice(0,ref.start)+value.slice(ref.start+ref.title.length);
      refs=refs.filter(row=>row!==ref).map(row=>row.start>ref.start?{...row,start:row.start-ref.title.length}:row);
    }
    let at=Math.min(skillSelection.current.start,value.length);
    for(const ref of refs)if(ref.start<at&&at<ref.start+ref.title.length)at=ref.start+ref.title.length;
    let insert='';const added:InlineSkillRef[]=[];
    for(const entry of fresh){const title=entry.path.split('/').pop()!;added.push({id:fileRefId(entry.id),title,file:true,start:at+insert.length});insert+=title;}
    value=value.slice(0,at)+insert+value.slice(at);
    setSkills([...refs.map(ref=>ref.start>=at?{...ref,start:ref.start+insert.length}:ref),...added].sort((a,b)=>a.start-b.start));
    setDraftValue(value);
    if(fresh.length)skillSelection.current={start:at+insert.length,end:at+insert.length};
  },[fileEntries,skills,draft.value,draft.outgoing,setDraftValue]);
  const skillProject=task?task.project_id:projectId;
  const skillScope=`${access.skills}/${skillProject}/${mode}`;
  const previousScope=useRef({binding,skillScope});
  useLayoutEffect(()=>{
    const sameDraft=previousScope.current.binding===binding;
    if(sameDraft&&previousScope.current.skillScope===skillScope)return;
    previousScope.current={binding,skillScope};
    if(sameDraft&&skills.length){
      let text=draft.value;
      // 技能胶囊随范围失效，预设提示词胶囊展开成完整文字保留
      for(const ref of skills.slice().reverse())text=text.slice(0,ref.start)+(ref.prompt??'')+text.slice(ref.start+ref.title.length);
      setDraftValue(text);
      if(savedDraft)savedDraft.draft=text;
    }
    skillSelection.current={start:0,end:0};
    setSkills([]);setSkillPicker(false);setSkillError('');
  },[binding,skillScope,skills,draft.value,setDraftValue,savedDraft]);
  useEffect(()=>{if(access.skills&&creationSkill){
    const {id,title,icon_url,slug}=creationSkill;
    const text=title+' 创建技能前先确认用途、输入和成果。保存至 outputs/技能名称/SKILL.md。长内容分段写入、检查，避免工具输出过长。';
    setSkills([{id,title,icon_url,slug,start:0}]);setDraftValue(text);
    skillSelection.current={start:text.length,end:text.length};focusSkill(n=>n+1);onCreationConsumed();
  }},[access.skills,creationSkill,setDraftValue,onCreationConsumed]);
  const changing=execution.active||execution.busy||draft.busy||files.busy||libraryUpload.busy||retrying;
  const disabled=preparing||readonly||changing||files.pending||libraryUpload.pending||!modelSelection.ready||messagesState!=='ready'||Boolean(eligible&&!execution.confirmed)||(mode==='工作'&&(!tasksEnabled||tasks.length>1&&!task));
  const entered=useRef<string|null>(null);
  const entryMode=useRef(onEntryMode);entryMode.current=onEntryMode;
  useEffect(()=>{
    if(view==='new'){entered.current=null;return;}
    if(view==='existing'&&conversationId&&entered.current!==conversationId&&messagesState==='ready'){
      if(latestInput){entered.current=conversationId;setExecutionMode(latestInput.execution_mode??'default');entryMode.current(task||latestInput.mode==='work'?'工作':'聊天');}
    }
  },[conversationId,view,messagesState,latestInput,task]);
  useEffect(()=>{setSelectedInput(null);},[conversationId]);
  const scroller=useRef<HTMLDivElement>(null);const follow=useRef(true);const scrolledTo=useRef(0);
  const [visibleInput,setVisibleInput]=useState<string|null>(null);
  // 这一问对应的回复：优先按运行记录对应，旧消息取它和下一问之间的最后一条
  const replyOf=(row:typeof inputs[number])=>{
    const at=messages.indexOf(row),end=messages.findIndex((message,index)=>index>at&&inputs.includes(message));
    const replies=messages.filter(message=>message.role==='assistant');
    return (replies.filter(message=>!!row.execution_run_id&&message.run_id===row.execution_run_id).at(-1)
      ??messages.slice(at+1,end<0?undefined:end).filter(message=>message.role==='assistant').at(-1))?.content;
  };
  function updateScroll(node: HTMLDivElement, scrolled=false) {
    const remaining = Math.max(0, node.scrollHeight - node.clientHeight - node.scrollTop);
    // 只有往上滚才停止跟随：内容长得快时，自动滚动后也会暂时离底部较远
    if(scrolled && (remaining < 60 || node.scrollTop < scrolledTo.current)) follow.current = remaining < 60;
    scrolledTo.current = node.scrollTop;
    node.toggleAttribute('data-history', !follow.current && remaining > 1);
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
  },[conversationId,welcome,skillsOpen,fileLibraryOpen]);
  const liveAnchor=execution.run&&messages.filter(row=>row.role==='user'&&row.run_id===execution.run?.id).at(-1)?.id||input?.id;
  const projectTitle=projects.find(row=>row.id===projectId)?.title;
  const frozenTitle=projects.find(row=>row.id===task?.project_id)?.title;
  const submit=()=>{
    if(preparing)return;
    follow.current=true;
    if(workbenchChat?.presentation==='floating')workbenchChat.restore();
    void draft.submit((accepted,unchanged)=>{
      if(unchanged){
        if(savedDraft)savedDraft.draft='';
        setSkills([]);
      }
      setQuoting(null);
      if(!accepted.steerRun){files.clear();setSelectedInput(null);}
    });
  };
  // 点“接着问”直接发送这一句，输入框里的草稿和附件保持不动
  const canFollowUp=!readonly&&!changing&&!preparing&&inputAllowed&&!draft.unknown&&messagesState==='ready';
  const askFollowUp=(value:string)=>{follow.current=true;void draft.submit(accepted=>{if(!accepted.steerRun)setSelectedInput(null);},value);};
  const ended=tasksEnabled&&inputAllowed&&eligible&&execution.confirmed&&execution.run?.phase==='ended'&&input?.id===latestInput?.id?execution.run:null;
  const planRun=ended?.execution_mode==='plan'&&ended.status==='completed'&&ended.plan?ended.id:null;
  const pausedGoal=ended?.execution_mode==='goal'&&ended.goal&&ended.goal.status!=='complete';
  const [collapsedPlan,setCollapsedPlan]=useState<string|null>(null);
  // 计划写好时正在打字，就不抢走输入框，只给出确认入口
  const typing=useRef(false);typing.current=Boolean(draft.value.trim());
  useLayoutEffect(()=>{if(planRun&&typing.current)setCollapsedPlan(planRun);},[planRun]);
  const planOpen=planRun!==null&&collapsedPlan!==planRun;
  const submitIssue=draft.error&&<PageState error onRetry={draft.unknown?submit:undefined}>{draft.error}</PageState>;
  const failed=execution.run?.phase==='ended'&&['failed','blocked'].includes(execution.run.status)&&input?.id===latestInput?.id;
  const retry=async()=>{
    if(!inputAllowed||!failed||!input||!eligible||changing||retryBusy.current)return;
    retryBusy.current=true;setRetrying(true);setRetryError('');
    if(retryRequest.current?.messageId!==input.id)retryRequest.current={messageId:input.id,key:createClientId()};
    try{await workspace.accept({conversationId:conversationId!,projectId,mode:input.mode,taskId:input.task_id??undefined,content:input.content,key:retryRequest.current.key,selection:modelSelection.selection,fileIds:input.file_ids,skillIds:input.skill_ids,executionMode:input.execution_mode});retryRequest.current=null;setSelectedInput(null);}
    catch(error){if(!workspace.handleLost(error))setRetryError('重试结果尚未确认，请再次重试。');}
    finally{retryBusy.current=false;setRetrying(false);}
  };
  const continueRun=async()=>{
    const run=execution.run;
    if(!tasksEnabled||!inputAllowed||!run||!input||changing||retryBusy.current||draft.unknown)return;
    retryBusy.current=true;setRetrying(true);setRetryError('');
    const nextMode=run.execution_mode==='plan'?'default':'goal';
    try{await workspace.accept({conversationId:conversationId!,projectId:task?task.project_id:projectId,mode:'work',taskId:input.task_id??undefined,content:run.execution_mode==='plan'?EXECUTE_PLAN:run.goal!.objective,key:run.id,selection:modelSelection.selection,fileIds:input.file_ids,skillIds:input.skill_ids,executionMode:nextMode});setExecutionMode(nextMode);setSelectedInput(null);}
    catch(error){if(!workspace.handleLost(error))setRetryError('操作结果尚未确认，请重新点击确认。');}
    finally{retryBusy.current=false;setRetrying(false);}
  };
  // 调整意见按计划保存：会话底部和预览窗口写的是同一份
  const [planNote,setPlanNote]=useState<{run:string;text:string}|null>(null);
  const confirmPlan=(run:string)=>({busy:retrying||changing||draft.unknown,text:planNote?.run===run?planNote.text:'',onText:(text:string)=>setPlanNote({run,text}),
    onExecute:()=>{follow.current=true;void continueRun();},onRevise:(text:string)=>{follow.current=true;void draft.submit(accepted=>{if(!accepted.steerRun)setSelectedInput(null);},text,'plan');}});
  const [planReading,setPlanReading]=useState(false);
  const plans=useMemo(()=>planMarks(messages),[messages]);
  const planView=(run:string|null|undefined,text:string|null|undefined):PlanView|undefined=>{
    if(!run||!text)return;
    const mark=plans.marks.get(run),current=run===planRun;
    return {text,version:mark?.version??plans.next,state:current?'待确认':mark?.state??null,download:`/api/conversations/${conversationId}/executions/${run}/plan?actor=${ownerId}`,
      onReading:setPlanReading,confirm:current?close=>{const actions=latest.current.confirmPlan(run);return <Suspense fallback={null}><PlanConfirm {...actions} onExecute={()=>{close();actions.onExecute();}} onRevise={value=>{close();actions.onRevise(value);}}/></Suspense>;}:undefined};
  };
  // 消息只在自己的内容变化时重画，里面的操作统一从这里取最新的一份
  const actions={workspace,replyAction,acceptReply,askFollowUp,confirmPlan,onNewReplyWork,onOpenConversation,onAccessLost,onOpenSource,selection:modelSelection.selection};
  const latest=useRef(actions);latest.current=actions;
  const [steady]=useState(()=>({
    lost:(error:unknown)=>latest.current.workspace.handleLost(error),accessLost:()=>latest.current.onAccessLost(),
    source:(scope:import('../types').WorkbenchId)=>latest.current.onOpenSource?.(scope),followUp:(value:string)=>latest.current.askFollowUp(value),
  }));
  const messageDeps=[messages,mode,tasksEnabled,readonly,messagesState,changing,conversationId,conversationTitle,grantKey,inputAllowed,latestInput?.id,canFollowUp,replyBusy,acceptBusy,task,ownerId,access.library,planRun,execution.active,Boolean(onOpenSource)];
  const reloadExecution=<button className="secondary-button" type="button" onClick={execution.reconcile}>重新读取执行状态</button>;
  const context=execution.run?.context_usage;
  const usedPercent=context&&context.window_tokens>0?Math.min(100,Math.max(0,Math.round(context.used_tokens/context.window_tokens*1000)/10)):0;
  const connections=useConnections(ownerId,Boolean(inspector)&&access.mcp,chrome.contextOpen);
  const inspectorAlert=[access.mcp&&connectionAlert(connections),usedPercent>=80&&`上下文已用 ${usedPercent}%`].filter(Boolean).join('；')||undefined;
  const contextInfo=mode==='工作'&&context&&<details className="conversation-context-window"
    onPointerEnter={event=>{if(event.pointerType==='mouse')event.currentTarget.open=true;}}
    onPointerLeave={event=>{if(event.pointerType==='mouse')event.currentTarget.open=false;}}
    onBlur={event=>{event.currentTarget.open=false;}}
    onKeyDown={event=>{if(event.key==='Escape')event.currentTarget.open=false;}}>
    <summary aria-label={`背景信息窗口：${usedPercent}% 已用`} aria-describedby="context-window-info" onClick={event=>{
      if('pointerType' in event.nativeEvent?event.nativeEvent.pointerType==='mouse':event.detail>0&&window.matchMedia('(hover: hover)').matches)event.preventDefault();
    }}>
      <i aria-hidden="true" style={{backgroundImage:`conic-gradient(currentColor ${usedPercent}%,rgb(var(--c-outline-variant)) 0)`}}/>
    </summary>
    <div id="context-window-info" role="tooltip"><strong>背景信息窗口：</strong><span>{usedPercent}% 已用</span><span>已用 {contextTokens(context.used_tokens)} 标记，共 {contextTokens(context.window_tokens)}</span></div>
  </details>;
  const draftLocked=changing||readonly||draft.unknown;
  const inlineMode=view==='existing'&&mode==='工作';
  const goalStatus=eligible&&execution.run?.goal?execution.run.question?'待补充信息':({active:'进行中',complete:'已完成',paused:'已暂停',blocked:'等待处理',budgetLimited:'已达用量上限',usageLimited:'已达用量上限'} as Record<string,string>)[execution.run.goal.status]??'已停止':'';
  // 标签同时是下一条消息的模式；开始写新内容后，不再挂上一个目标的状态。
  const goalLabel=executionMode==='goal'&&goalStatus&&(execution.active||!draft.value)?`目标 · ${goalStatus}`:modeName;
  const modeTag=executionMode!=='default'&&<RemovableTag label={inlineMode?goalLabel:modeLabel} action={`关闭${modeLabel}`} disabled={draftLocked}
    icon={executionMode==='goal'?<Target size={14}/>:<Lightbulb size={14}/>} onRemove={()=>setExecutionMode('default')}
    description={inlineMode?undefined:executionMode==='plan'?'先制定计划，确认后再执行':'围绕目标持续推进，可随时停止'}/>;
  const maxLength=steering?4000:10000-(workbenchChat?workbenchChat.label.length+8:0);
  function editText(value:string){
    if(draft.outgoing&&skills.length)setSkills([]);
    setDraftValue(value);
    if(savedDraft)savedDraft.draft=value;
    if(skillError)setSkillError('');
  }
  function editSkills(value:string,refs:InlineSkillRef[]){
    // 正文里删掉附件胶囊，等同移除这个文件
    for(const ref of skills)if(ref.file&&!refs.some(row=>row.id===ref.id)){removingFiles.current.add(ref.id);files.inline.remove(ref.id.slice(5));}
    setSkills(refs);
    editText(value);
  }
  function focusAt(offset:number){
    skillSelection.current={start:offset,end:offset};
    focusSkill(n=>n+1);
  }
  function replaceSkills(start:number,end:number,skill?:Skill){
    if(draftLocked||!access.skills||mode!=='工作')return;
    const before=skills.filter(ref=>ref.start+ref.title.length<=start);
    const after=skills.filter(ref=>ref.start>=end);
    const insert=skill?.title??'';
    const value=draft.value.slice(0,start)+insert+draft.value.slice(end);
    if(skill&&value.length>maxLength){setSkillError('插入技能会超出字数上限，请缩短正文后再试。');return;}
    if(skill&&before.length+after.length>=20){setSkillError('每次工作最多选择 20 个技能。');return;}
    if(skill)before.push({id:skill.id,title:skill.title,icon_url:skill.icon_url,slug:skill.slug,start});
    const delta=insert.length-(end-start);
    editSkills(value,before.concat(after.map(ref=>({...ref,start:ref.start+delta}))));
    focusAt(start+insert.length);
  }
  function pickSkill(skill:Skill){
    setSkillPicker(false);
    const same=skills.find(ref=>ref.id===skill.id);
    if(same){focusAt(same.start+same.title.length);return;}
    let {start,end}=skillSelection.current;
    start=Math.min(start,draft.value.length);end=Math.min(end,draft.value.length);
    for(const ref of skills){
      const right=ref.start+ref.title.length;
      if(ref.start<start&&start<right)start=start===end?right:ref.start;
      if(ref.start<end&&end<right)end=right;
    }
    replaceSkills(start,end,skill);
  }
  // 预设提示词胶囊：expand 为 true 时换成完整提示词，否则删除
  function settlePrompt(ref:InlineSkillRef,expand:boolean){
    const insert=expand?ref.prompt??'':'';
    const delta=insert.length-ref.title.length;
    editSkills(draft.value.slice(0,ref.start)+insert+draft.value.slice(ref.start+ref.title.length),
      skills.filter(row=>row!==ref).map(row=>row.start>ref.start?{...row,start:row.start+delta}:row));
    focusAt(ref.start+insert.length);
  }
  // 点预设题：把完整提示词直接放进输入框，员工看得到、能改，再自己发送。
  // 上一次放进去的预设还没改动时整段替换，否则放在已有内容前面。
  function insertPrompt(item:PresetPrompt){
    if(draftLocked||readonly)return;
    let value=draft.value,refs=skills;
    if(presetText.current&&value.startsWith(presetText.current)&&!refs.some(ref=>ref.start<presetText.current.length)){
      value=value.slice(presetText.current.length).replace(/^\n/,'');
      refs=refs.map(ref=>({...ref,start:ref.start-(draft.value.length-value.length)}));
    }
    const head=item.prompt+(value?'\n':'');
    if((head+value).length>maxLength)return;
    presetText.current=item.prompt;
    editSkills(head+value,refs.map(row=>({...row,start:row.start+head.length})));
    focusAt(item.prompt.length);
  }
  const fileAction=(id:string,action:InlineFileAction)=>{
    const entry=id.slice(5);
    if(action==='preview')files.inline.preview(entry);else if(action==='retry')files.inline.retry();else files.inline.remove(entry);
  };
  const removeSkill=(id:string)=>{
    const ref=skills.find(row=>row.id===id);
    if(ref?.prompt!==undefined)settlePrompt(ref,false);
    else if(ref)replaceSkills(ref.start,ref.start+ref.title.length);
  };
  const expandSkill=(id:string)=>{const ref=skills.find(row=>row.id===id);if(ref?.prompt!==undefined)settlePrompt(ref,true);};
  const openSkills=()=>{setSkillError('');setSkillPicker(true);};
  const startQuestion=()=>workbenchChat?.start(draft.value);
  const blockNew=draft.busy||draft.unknown||files.busy||files.dirty||libraryUpload.pending||retrying;
  const replyContext=replyDraft&&(preparing?<span className="reply-context" role="status">{handoff.error?<>{handoff.error} <button type="button" className="source-link" onClick={handoff.retry}>重试</button></>:<><LoaderCircle size={14} className="run-activity__spinner" aria-hidden="true"/>{replyDraft.long?'正在压缩对话内容…':'正在准备对话背景…'}</>}</span>:<ReplySource summary={handoff.data?.summary} key={replyDraft.answer} title={replyDraft.title} url={handoffUrl!} count={replyDraft.count} owner={ownerId} lost={workspace.handleLost} onRemove={()=>{droppedReply.current=replyDraft.answer;onDropReply();}}/>);
  const composer=<Composer placeholder={workbenchChat&&mode==='聊天'?workbenchPlaceholder(workbenchChat):undefined} steering={steering&&!draft.unknown} modeControl={modeTag} maxLength={maxLength} sourceContext={quote?<div className="composer-quote"><Quote size={14} aria-hidden="true"/><p title={quote}>{quote}</p><button type="button" className="icon-button" aria-label="取消引用" data-tooltip="取消引用" disabled={draftLocked} onClick={()=>setQuoting(null)}><X size={14}/></button></div>:replyContext} workActions={<>{access.library&&<button type="button" disabled={changing||readonly} onClick={files.openUpload}><Files size={14}/>文件</button>}{access.skills&&<button type="button" disabled={draftLocked} onClick={openSkills}><Puzzle size={14}/>插件</button>}</>} fileControl={files.control(draftLocked,mode==='工作'?{active:executionMode,skills:access.skills?openSkills:undefined,select:(value:string)=>setExecutionMode(current=>current===value?'default':value==='plan'?'plan':'goal')}:undefined)} modelControl={modelSelection.control(changing||readonly,contextInfo)}
    skillDraft={{refs:draft.outgoing?[]:skills,selection:skillSelection,focusRequest:skillFocus,locked:draftLocked,onEdit:editSkills,onRemove:removeSkill,onExpand:expandSkill,fileState:id=>files.inline.state(id.slice(5)),onFileAction:fileAction}} readOnly={readonly} compact={phone||mode==='聊天'&&!(welcome&&!workbenchChat)} empty={welcome} mode={mode} value={draft.value} onChange={editText} onSubmit={submit} onStop={execution.active?execution.stop:undefined} stopDisabled={draft.busy||execution.busy||!execution.confirmed||Boolean(execution.run?.stop_requested)} projects={projects} projectId={projectId} onProjectChange={onProjectChange} projectSaving={readonly||projectAssociation.busy||changing} busy={draft.busy||execution.busy} disabled={disabled||draft.unknown} />;
  if(skillsOpen)return <Skills {...chrome} grantKey={grantKey} admin={admin} owner={ownerId} projects={projects} onCreate={tasksEnabled?onCreateSkill:undefined}/>;
  if(fileLibraryOpen)return <><FileLibrary key={ownerId} {...chrome} projects={projects} owner={ownerId} upload={libraryUpload} onAccessLost={workspace.handleLost}
    workEnabled={tasksEnabled} onUse={onLibraryNew}/>{draft.confirmation}</>;
  // 把文件拖到聊天界面，松开即添加到输入框并开始上传
  const acceptsDrop=(event:DragEvent<HTMLElement>)=>access.library&&!readonly&&!draftLocked&&event.dataTransfer.types.includes('Files');
  const dropHandlers={
    onDragEnter:(event:DragEvent<HTMLElement>)=>{if(!acceptsDrop(event))return;event.preventDefault();dragDepth.current++;setDropping(true);},
    onDragOver:(event:DragEvent<HTMLElement>)=>{if(!acceptsDrop(event))return;event.preventDefault();event.dataTransfer.dropEffect='copy';},
    onDragLeave:()=>{dragDepth.current=Math.max(0,dragDepth.current-1);if(!dragDepth.current)setDropping(false);},
    onDrop:(event:DragEvent<HTMLElement>)=>{dragDepth.current=0;setDropping(false);if(!acceptsDrop(event))return;event.preventDefault();files.dropFiles(event.dataTransfer.items);},
  };
  return <main ref={panel} {...dropHandlers} className="app-main conversation-screen" onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented&&workbenchChat&&presentation!=='session'&&!document.querySelector('dialog[open],[popover]:popover-open')){event.preventDefault();if(presentation==='full')workbenchChat.restore();else workbenchChat.close();}}}>
    {workbenchChat&&presentation!=='session'?<WorkbenchChatHeader started={view==='existing'} onNew={startQuestion} blocked={blockNew} context={workbenchChat} mode={mode} onModeChange={onModeChange} locked={view!=='new'||changing||messagesState!=='ready'} workEnabled={tasksEnabled}/>:<TopBar {...chrome} contextEnabled={view!=='new'} contextLabel={inspector?'会话详情':undefined} contextAlert={inspector?inspectorAlert:undefined} titleBadge={inspector&&mode==='工作'&&view!=='new'&&<span className="work-mode-badge">工作模式</span>} action={<>{workbenchChat&&<button className="workbench-new" title="新会话" aria-label="新会话" disabled={blockNew} onClick={startQuestion}>新会话</button>}{phone&&!workbenchChat&&view==='existing'&&onNewChat&&<button className="icon-button header-new-chat" type="button" aria-label="新建对话" onClick={onNewChat}><SquarePen size={18} strokeWidth={1.75}/></button>}</>} leading={replyDraft?<button className="icon-button" aria-label="返回原聊天" data-tooltip="返回原聊天" disabled={draft.busy||files.busy||draft.unknown} onClick={()=>onReturnToChat(draft.value,files.dirty||libraryUpload.pending||skills.length>0||executionMode!=='default')}><ArrowLeft size={18}/></button>:workbenchChat?<button className="icon-button" data-tooltip="返回工作台" aria-label="返回工作台" onClick={workbenchChat.restore}><ArrowLeft size={18}/></button>:undefined} title={replyDraft?'新工作':view==='new'?(mode==='工作'?'新工作':'新聊天'):conversationTitle} subtitle={mode==='工作'&&task?`任务：${taskTitle(task)}`:projectTitle}
      tabs={view==='new'?<SegmentedControl value={mode} options={tasksEnabled?['聊天','工作']:['聊天']} disabled={changing||messagesState!=='ready'} onChange={onModeChange} label="会话模式"/>:undefined}/>}
    {inspector?.target&&createPortal(<div className="work-inspector" key={grantKey+ownerId+conversationId} role="region" aria-label={inspectorTab+'内容'}>
      {projectId&&<div className="inspector-tabs"><SegmentedControl label="会话详情页签" value={inspectorTab} options={['会话状态','项目详情'] as const} onChange={inspector.select}/></div>}
      {inspectorTab==='会话状态'?<SessionStatus mode={mode} sourceCache={sourceCache} messages={messages} messageState={messagesState} scopes={inspector.scopes} connections={access.mcp?connections:null}
        task={task} taskProject={frozenTitle} context={context} percent={usedPercent} conversation={view==='existing'?conversationId:null} owner={ownerId}
        projectControl={<ProjectControl owner={ownerId} projects={projects} projectId={projectId} locked={readonly||projectAssociation.busy||changing} onProject={onProjectChange} onCreate={inspector.onCreate}/>}/>:
        <ProjectDetails owner={ownerId} projects={projects} projectId={projectId} tasks={workspace.tasks} tasksReady={tasksEnabled&&workspace.taskState==='ready'}
          locked={readonly||projectAssociation.busy||changing} onProject={onProjectChange} onTask={inspector.onTask} onCreate={inspector.onCreate}/>}
    </div>,inspector.target)}
    {mode==='工作'&&(Boolean(task&&task.project_id!==projectId)||tasks.length>1)&&<div className="ai-conversation-source">
      {task&&task.project_id!==projectId&&<span>当前任务归属：{frozenTitle??'未关联项目'} · {taskLabel(task)}</span>}
      {tasks.length>1&&<WorkbenchOptionMenu label="选择继续任务" value={task?.id??''} options={tasks.map(row=>({value:row.id,label:taskTitle(row),disabled:changing}))} onSelect={onTaskChange}/>}
    </div>}
    {projectAssociation.error&&<PageState error onRetry={projectAssociation.retry}>{projectAssociation.error}</PageState>}
    {readonly&&<PageState>这是无主历史会话，仅供只读查看。</PageState>}
    {mode==='工作'&&!tasksEnabled&&<PageState>任务模块当前不可用；可以新建聊天会话。</PageState>}
    {tasks.length>1&&!task&&mode==='工作'&&<PageState>请选择要继续的任务；历史任务保持各自独立。</PageState>}
    {welcome?<section className={workbenchChat?"ask-start":"new-conversation-empty"}>
      <div className="new-conversation-empty__content">{workbenchChat?<WorkbenchChatWelcome context={workbenchChat} mode={mode} disabled={disabled} onSelect={value=>editSkills(value,[])}/>:<HomeGreeting key={mode} mode={mode} projectTitle={projectTitle||undefined}/>}</div>
      <div className="new-conversation-empty__input">{composer}{submitIssue}{!workbenchChat&&<HomePrompts mode={mode} scopes={inspector?.scopes??[]} mcp={access.mcp} disabled={draftLocked||!!draft.outgoing} onSelect={insertPrompt}/>}</div></section>:
      <>
        {inputs.length>1&&<ConversationMap key={conversationId} inputs={inputs} replyOf={replyOf} current={visibleInput} onJump={id=>{follow.current=false;document.getElementById(`message-${id}`)?.scrollIntoView({block:'start',behavior:scrollBehavior()});}}/>}
      <section className="work-thread">
        <div className="work-thread__messages" ref={scroller} tabIndex={0} aria-label="对话内容" onClickCapture={event=>{
          if((event.target as Element).closest('summary')) follow.current=false;
        }} onScroll={event=>{const node=event.currentTarget;updateScroll(node,true);const visible=[...inputs].reverse().find(row=>(document.getElementById(`message-${row.id}`)?.offsetTop??Infinity)<=node.scrollTop+80);setVisibleInput(visible?.id??inputs[0]?.id??null);}}>
        <div className="thread-content">
        {messagesState==='loading'&&!messages.length&&<WorkbenchLoading local skeleton="text" title="正在读取会话…"/>}
        {messagesState==='error'&&<PageState error onRetry={()=>void workspace.readMessages().catch(()=>{})}>会话内容读取失败，已确认正文保留。</PageState>}
        {messagesState==='ready'&&!messages.length&&!outgoing&&<div className="conversation-empty-state"><MessageCircle size={18}/><p>这个会话还没有内容。</p></div>}
        {messages.map((message,index)=>{
          const currentInput=message.id===input?.id,live=currentInput||message.id===liveAnchor;
          // 计划的调整意见和按钮状态只影响待确认的那一版
          const confirming=planRun!==null&&(message.run_id===planRun||live);
          return <Steady key={message.id} deps={[...messageDeps,message,currentInput,live&&message.id===liveAnchor,live?execution.run:null,...(confirming?[planNote,retrying,draft.unknown]:[])]} render={()=>{
          const assistant=message.role==='assistant';
          const source=assistant&&message.mode==='chat'&&mode==='聊天'&&tasksEnabled&&!readonly&&messagesState==='ready'
            ? (message.run_id?inputs.find(row=>row.execution_run_id===message.run_id):messages.slice(0,index).reverse().find(row=>row.role==='user')):undefined;
          const newWork=source&&(!source.execution_status||source.execution_status==='completed')?()=>{
            const history=messages.slice(0,index+1).filter(row=>row.role==='user'||row.role==='assistant');
            latest.current.onNewReplyWork({
              conversation:message.conversation_id,answer:message.id,title:conversationTitle,access:grantKey,
              value:'',count:history.length,long:new Blob(history.map(row=>row.content)).size>128*1024
            });
          }:undefined;
          // 聊天回复才有：重新生成只在最后一条回复上，新开会话每条都有
          const replyActions=assistant&&message.mode==='chat'&&mode==='聊天'&&!readonly&&messagesState==='ready'&&!changing&&Boolean(conversationId);
          const regenerate=replyActions&&index===messages.length-1&&message.run_id&&inputAllowed?()=>void latest.current.replyAction(()=>latest.current.workspace.regenerate(conversationId!,message.id,latest.current.selection),'重新生成没有开始，请稍后再试。'):undefined;
          const branch=replyActions?()=>void latest.current.replyAction(async()=>{const created=await latest.current.workspace.branch(conversationId!,message.id);toast('已新开会话，原会话保持不变。',{tone:'success'});latest.current.onOpenConversation(created.id);},'新开会话没有成功，请稍后再试。'):undefined;
          // 图表回复可以生成图片，标题用对应的提问
          const askedRow=assistant&&message.content.includes('```visual')?messages.slice(0,index).reverse().find(row=>row.role==='user'):undefined;
          const pictured=askedRow&&messageText(askedRow);
          // 用户提问：从这里新开会话时，这句放进新会话的输入框；修改只对最后一条提问开放
          const askedActions=!assistant&&message.role==='user'&&!message.run_id&&message.mode==='chat'&&mode==='聊天'&&!readonly&&messagesState==='ready'&&!changing&&Boolean(conversationId);
          const asked=messageText(message);
          const forkAsked=askedActions?()=>void latest.current.replyAction(async()=>{const created=await latest.current.workspace.branch(conversationId!,message.id);const said=splitQuote(asked);forkedTo.current=created.id;if(said.quote)setQuoting({conversation:created.id,text:said.quote});latest.current.onOpenConversation(created.id,said.text);},'新开会话没有成功，请稍后再试。'):undefined;
          const editAsked=askedActions&&message.id===latestInput?.id&&inputAllowed?(text:string)=>latest.current.replyAction(()=>latest.current.workspace.edit(conversationId!,message.id,message.content.slice(0,message.content.length-asked.length)+text,latest.current.selection),'修改没有成功，原来的内容还在。'):undefined;
          // 会话内验收：本人的待验收任务，且这条回复正是最新一次运行
          const reviewable=assistant&&mode==='工作'&&tasksEnabled&&!readonly&&messagesState==='ready'&&!!task&&!!message.run_id&&message.run_id===task.latest_run&&(!message.task_id||message.task_id===task.id)&&!execution.active;
          const review=reviewable&&task&&!task.plan_ready&&(task.status==='review'||task.status==='completed')?{done:task.status==='completed',busy:acceptBusy,onAccept:()=>void latest.current.acceptReply(task,message.run_id!)}:undefined;
          const runId=assistant?message.run_id:currentInput?execution.run?.id:message.execution_run_id;
          // 写入记忆的提示固定跟在过程后面：回复生成中和完成后是同一处，展开和撤销不会丢
          const answer=assistant||!runId?undefined:messages.find(row=>row.role==='assistant'&&row.run_id===runId),live=!assistant&&runId&&currentInput?execution.run:null;
          const memories=answer?.memories??live?.memories,chats=answer?.chats??live?.chats;
          const terminal=assistant||(currentInput?execution.run?.phase==='ended':Boolean(message.execution_ended_at));
          const artifacts=access.library&&runId&&terminal&&<FileVersions key={`${ownerId}/${runId}/artifacts`} owner={ownerId} runId={runId} terminal onAccessLost={steady.lost}/>;
          const attachments=access.library&&Boolean(message.file_ids?.length)&&<FileVersions key={`${ownerId}/${message.id}/files`} owner={ownerId} ids={message.file_ids} onAccessLost={steady.lost}/>;
          return <div className={`conversation-entry conversation-entry--${assistant?'assistant':'user'}`} id={`message-${message.id}`}>
          {assistant?<><div className="chat-turn chat-turn--assistant" data-mode={message.mode}><Suspense fallback={<p>{loadingText(message.content)}</p>}><MessageBody content={message.content} plan={planView(message.run_id,message.plan)} onFollowUp={canFollowUp&&index===messages.length-1?steady.followUp:undefined} onNewWork={newWork} review={review} onRegenerate={regenerate} onBranch={branch} actionBusy={replyBusy} messageId={!readonly?message.id:undefined} rating={message.answer_rating} evidence={message.business_evidence} onAccessLost={steady.accessLost} onOpenSource={onOpenSource&&steady.source} question={pictured} sentAt={message.created_at}>{artifacts}</MessageBody></Suspense></div>{attachments}</>
            :<UserMessage text={asked} sentAt={message.created_at} busy={replyBusy} onFork={forkAsked} onEdit={editAsked}>{attachments}</UserMessage>}
        {message.role==='user'&&((currentInput&&execution.run)||message.execution_status)&&!readonly&&<RunActivity ownerId={ownerId} key={`${ownerId}/${message.id}`} message={message} liveRun={currentInput?execution.run:null} onAccessLost={steady.accessLost}/>}
          {!!chats?.length&&<Suspense fallback={null}><PastChats items={chats} openable={id=>latest.current.workspace.conversations.some(row=>row.id===id&&!row.archived)} onOpen={id=>latest.current.onOpenConversation(id)}/></Suspense>}
          {!!memories?.length&&<Suspense fallback={null}><MemoryUpdates items={memories} owner={ownerId} readonly={readonly} onAccessLost={steady.accessLost}/></Suspense>}
          {message.id===liveAnchor&&execution.run?.output&&!messages.some(row=>row.role==='assistant'&&row.run_id===execution.run?.id)&&<div className="chat-turn chat-turn--assistant" data-mode={message.mode}><Suspense fallback={<p>{loadingText(execution.run.output)}</p>}><MessageBody content={execution.run.output} plan={planView(execution.run.id,execution.run.plan)} pending={execution.active}>{artifacts}</MessageBody></Suspense></div>}
          {message.role==='user'&&!messages.some(row=>row.role==='assistant'&&row.run_id===runId)&&!(currentInput&&execution.run?.output)&&artifacts}
        </div>;}}/>;})}
        {goalStatus&&<p className="sr-only" role="status">目标：{goalStatus}</p>}
        {!pendingLabel&&eligible&&(!hasReply||execution.run||execution.confirmed)&&<div className={`ai-run-state conversation-state${!execution.run&&execution.confirmed&&!changing&&messagesState==='ready'?'':' sr-only'}`} aria-live="polite">
          <span>{execution.run?.phase==='ended'?taskStatusLabel(execution.run.status):execution.active?execution.run?.stop_requested?'正在停止回复…':execution.run?.output?'正在回复…':'正在准备回复…':execution.confirmed?execution.ready?'消息已接受，回复尚未开始。':execution.availability:'正在读取回复状态…'}</span>
          {!execution.run&&execution.confirmed&&!changing&&messagesState==='ready'&&!execution.ready&&!execution.error&&reloadExecution}
        </div>}
        {eligible&&execution.confirmed&&!changing&&inputs.length>1&&((!execution.run&&execution.ready)||selectedInput!==null)&&<WorkbenchOptionMenu label="选择待执行消息" value={input?.id??''} options={inputs.map(row=>({value:row.id,label:messageText(row),disabled:changing}))} onSelect={setSelectedInput}/>}
        {execution.run?.phase==='ended'&&execution.run.status!=='completed'&&<p className="conversation-state">{execution.run.stop_reason==='output_limit'?'单次输出达到上限，本轮已停止。':execution.run.status==='stopped'?'回复已停止。':'本次回复未完成。'}{execution.run.output?'已生成的内容已保留。':'你的消息已保留。'}{task?'可以继续补充当前任务。':'可以继续发送消息。'}</p>}
        {inputAllowed&&eligible&&execution.confirmed&&(failed||!execution.run&&execution.ready&&!changing)&&<div className="conversation-retry"><button type="button" className="secondary-button" disabled={changing} aria-busy={retrying||execution.busy} onClick={failed?()=>void retry():execution.start}><RotateCw size={14}/>{retrying?'正在重试…':'重试'}</button></div>}
        {outgoing&&<div className="conversation-entry conversation-entry--user" aria-label="正在发送"><Said>{outgoing}</Said></div>}
        {pendingLabel&&<div className="ai-run-state conversation-state" role="status"><LoaderCircle className="run-activity__spinner" size={14} aria-hidden="true"/><span className="ui-shimmer-text">{pendingLabel}</span></div>}
        {retryError&&<p className="conversation-state" role="alert">{retryError}</p>}
        {execution.error&&<PageState error>{execution.error}{reloadExecution}</PageState>}
        {workspace.startIssue&&!execution.active&&!execution.run&&<PageState error onRetry={execution.reconcile}>{workspace.startIssue}</PageState>}
        {submitIssue}
        </div>
      </div>
      <div className="thread-jump"><button type="button" className="icon-button" aria-label="回到最新回复" data-tooltip="回到最新回复" onClick={()=>{
        const node=scroller.current!;
        node.focus({preventScroll:true});
        node.scrollTo({top:node.scrollHeight,behavior:scrollBehavior()});
      }}><ArrowUp size={18}/></button></div>
        {question&&execution.run&&<Suspense fallback={null}><ExecutionQuestion key={question.id} run={execution.run} owner={ownerId} hidden={collapsedQuestion===question.id} onClose={()=>setCollapsedQuestion(question.id)} onAnswered={execution.reconcile} onAccessLost={workspace.handleLost}/></Suspense>}
        {question&&collapsedQuestion===question.id&&<button className="execution-question-reminder" type="button" onClick={()=>setCollapsedQuestion(null)}>需要用户输入 · 继续回答</button>}
        {planRun&&<Suspense fallback={null}><PlanConfirm key={planRun} hidden={!planOpen} covered={planReading} {...confirmPlan(planRun)} onClose={()=>setCollapsedPlan(planRun)}/></Suspense>}
        {planRun&&!planOpen&&<button className="execution-question-reminder" type="button" onClick={()=>{setExecutionMode('plan');setCollapsedPlan(null);}}>计划待确认 · 查看并执行</button>}
        {pausedGoal&&<button className="execution-question-reminder" type="button" disabled={retrying||changing||draft.unknown} onClick={()=>void continueRun()}>目标{goalStatus} · 继续目标</button>}
        {(!question||collapsedQuestion===question.id)&&!planOpen&&composer}</section></>}
    {skillError&&<p className="conversation-state" role="alert">{skillError}</p>}
    {access.skills&&skillPicker&&<Suspense fallback={null}><SkillPicker owner={ownerId} projectId={skillProject} onClose={()=>setSkillPicker(false)} onPick={pickSkill}/></Suspense>}
    {files.panel}
    {view==='existing'&&conversationId&&!readonly&&messages.length>0&&<Suspense fallback={null}><SelectionBar
      canAsk={id=>mode==='聊天'&&messagesState==='ready'&&!changing&&messages.some(row=>row.id===id&&row.mode==='chat')}
      onAsk={(id,text)=>void replyAction(async()=>{const created=await workspace.branch(conversationId,id);forkedTo.current=created.id;setQuoting({conversation:created.id,text});onOpenConversation(created.id);},'支线对话没有打开，请稍后再试。')}
      onQuote={text=>{if(draftLocked)return;setQuoting({conversation:conversationId,text});requestAnimationFrame(focusInput);}}/></Suspense>}
    {dropping&&<div className="conversation-drop" aria-hidden="true"><Upload size={24}/><strong>松开即可添加到对话</strong><small>文件会立即上传，放进输入框后可预览或移除</small></div>}
    {draft.confirmation}
  </main>;
}
