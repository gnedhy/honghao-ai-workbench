import {freshTab,tabToField} from '../components/tabKey';
import {Suspense,lazy,useEffect,useRef,useState} from 'react';
import {Composer} from '../components/Composer';
import {X} from '../icons';
import {keepJust} from './justDone';
import {toast} from '../components/Toaster';
import {useSheetMode} from '../components/sheet';
import {AskedChats} from './AskedChats';
import type {Conversation,CurrentUser,Project} from '../types';
import type {Work} from '../workbenches/workManagementShared';
import {useHeldCard} from './heldCard';
import type {HandOffDraft} from './ChatWork';
import {CONTINUE_WORK,difference,withLast,type WorkFrom} from '../workbenches/aiArrival';
import {makeProject} from './newProject';
import {shortTitle} from './shortTitle';
import {PLAN_DAY,PROJECT_CARD,type ProjectAsk} from '../workbenches/projectAsk';
import {useReportTalk} from '../workbenches/reportTalk';
import {isMyResult,useAwardTalk} from '../workbenches/airesultsTalk';
import {createClientId} from '../clientId';
import {useKeptDraft} from './keptDraft';
import {useModelSelection} from './ModelSelection';
import {handOver,isQuestion,maySort,mayBeWork,sortSentence,type ArrangeItem} from './useChatWork';
import {useWorkspaceFiles} from './WorkspaceFiles';
import {type FileVersion} from './fileVersions';
import './pageComposer.css';

const HandOff=lazy(()=>import('./ChatWork').then(module=>({default:module.HandOff})));
const ArrangeCard=lazy(()=>import('../workbenches/ArrangeCard'));
const ProjectCard=lazy(()=>import('../workbenches/ProjectCard'));
const TIPS=['上期有哪些获奖案例？','财务部门有哪些可借鉴的 AI 用法？','帮我把我的用法整理成提报'];
export type PageKind='team'|'task'|'award'|'find';
export type PageQuestion={text:string;files:FileVersion[];selection:{model:string;effort:string}|undefined};
const HINT:Record<PageKind,[string,string]>={team:['写下要安排的事，或问一句','写下要安排的事，或问一句'],task:['写下要交给 AI 的事，或问一句','交给 AI 做，或问一句'],award:['问成果，或找能借鉴的做法','问成果，或找能借鉴的做法'],find:['写下要做的事，或问一句','写下要做的事，或问一句']};

/** 页面底部的输入框：要安排的、要 AI 做的先出卡片，提问就在这一页上回答。 */
export function PageComposer({page,start,onClose,arranges=true,user,projects,works,away,asked,unread,onContinue,onAsk,onStarted,onMore,onLost}:{page:PageKind;/** 从搜索框带过来的一句，马上处理；取消了就回到搜索框 */start?:string;onClose?:()=>void;/** 能不能给同事安排事 */arranges?:boolean;user:CurrentUser;projects:Project[];/** 能不能把事交给 AI */works:boolean;
  /** 回答的卡片开着，它自己带输入框 */away:boolean;/** 在这一页问过的聊天，新的在前 */asked:Conversation[];/** 有新回复没看的聊天 */unread:string;onContinue:(chat:string)=>void;onAsk:(question:PageQuestion)=>void;onStarted:()=>void;onMore:(work:Partial<Work>)=>void;onLost:(error:unknown)=>boolean}) {
  const phone=useSheetMode(),box=useRef<HTMLDivElement>(null);
  const [text,setText]=useState(start??''),[looking,setLooking]=useState(false),[focused,setFocused]=useState(false),[day,setDay]=useState('');
  const [card,setCard]=useHeldCard<{kind:'work';draft:HandOffDraft}|{kind:'arrange';items:ArrangeItem[]}|{kind:'project';ask:ProjectAsk}>(`page/${user.id}/${page}`);
  const model=useModelSelection(user.id,()=>onLost({status:401})),files=useWorkspaceFiles('page/'+page,user.id,null,onLost);
  useKeptDraft(`${user.id}/page/${page}`,'',{text,files:files.entries},saved=>{setText(saved.text);files.restore(saved.files);});
  const opened=useReportTalk(),talk=page==='team'?opened:null,sharing=useAwardTalk(),award=page==='award'?sharing:null;
  useEffect(()=>{if(talk?.focus)requestAnimationFrame(()=>field()?.focus());},[talk?.focus]);
  const alive=useRef(true);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const field=()=>box.current?.querySelector<HTMLTextAreaElement>('textarea');
  const back=()=>{setCard(null);if(onClose)return onClose();requestAnimationFrame(()=>field()?.focus());};
  const clear=()=>{setCard(null);setText('');files.clear();onClose?.();};
  const ask=()=>{const question={text:text.trim(),files:files.entries.flatMap(entry=>entry.version??[]),selection:model.selection};clear();onAsk(question);};
  const submit=async()=>{
    const said=text.trim();if(!said||looking)return;
    if(files.busy||files.pending){toast('文件还没传完，稍等一下。',{tone:'info'});return;}
    // 周报页：不是提问的，就是让 AI 改周报
    if(talk){if(!talk.send||isQuestion(said))return ask();setText('');field()?.blur();if(!await talk.send(said)&&alive.current)setText(now=>now||said);return;}
    // 成果共享：讲自己用 AI 做成了什么，就填成申报表
    if(award?.fill&&isMyResult(said)&&!files.entries.length){setText('');field()?.blur();award.fill(said);return;}
    const people=page==='team'||page==='find'&&arranges;
    if(page==='team'&&!files.entries.length&&makeProject(said))return;
    if(!day&&(!maySort(said)&&(isQuestion(said)||page!=='team'&&!mayBeWork(said))||!works&&!people))return ask();
    setLooking(true);
    const sorted=await sortSentence(said,user.id,page==='find'?'':page).catch(()=>null);
    if(!alive.current)return;setLooking(false);
    if(sorted?.kind==='arrange'&&sorted.items.length&&page!=='award'&&(page!=='find'||arranges)){setCard({kind:'arrange',items:day?sorted.items.map(item=>({...item,due:item.due||day})):sorted.items});setDay('');}
    else if(sorted?.kind==='work'&&works)setCard({kind:'work',draft:{text:said,sorted,messages:0,notes:files.entries.map(entry=>entry.path.split('/').pop()!)}});
    else ask();
  };
  const begin=useRef(submit);begin.current=submit;
  useEffect(()=>{if(start)void begin.current();},[start]);
  // 没有点着别的地方时，按 Tab 直接到输入框
  useEffect(()=>{
    freshTab();const key=(event:KeyboardEvent)=>{if(tabToField(event)){const target=field();if(target){event.preventDefault();target.focus();}}};
    document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key);
  },[]);
  // 项目页点了新建、编辑：输入框换成项目卡片
  useEffect(()=>{
    if(page!=='team')return;
    const open=(event:Event)=>setCard({kind:'project',ask:(event as CustomEvent<ProjectAsk>).detail});
    const plan=(event:Event)=>{setCard(null);setDay((event as CustomEvent<string>).detail);requestAnimationFrame(()=>field()?.focus());};
    window.addEventListener(PROJECT_CARD,open);window.addEventListener(PLAN_DAY,plan);return()=>{window.removeEventListener(PROJECT_CARD,open);window.removeEventListener(PLAN_DAY,plan);};
  });
  /** 交出去：从做好的事接着做的，带上上次的结果和文件 */
  const hand=async(order:{title:string;content:string;submission_key:string;project_id:string|null},from?:WorkFrom,ids=files.ids)=>{
    const chat=from?.chat??null,made=await handOver(chat,{...order,content:from?withLast(order.content,from):order.content,with_context:false,execution_mode:'default',file_ids:[...ids,...from?.files??[]],skill_ids:[]},user.id,model.selection);
    keepJust({owner:user.id,mark:null,chat:made.conversation.id,title:order.title,note:'AI 正在做 · 今天'});clear();toast('已交给 AI，做好了会通知你',{tone:'success'});onStarted();
  };
  // AI工作里点了「延伸任务」：和上次不一样的先出卡片，一样就直接交
  useEffect(()=>{
    if(page!=='task')return;
    const go=async(event:Event)=>{
      const {text:said,from}=(event as CustomEvent<{text:string;from:WorkFrom}>).detail,differs=difference(said,from);setText(said);setLooking(true);
      const sorted=await sortSentence(said,user.id,page).catch(()=>null);if(!alive.current)return;setLooking(false);
      const work=sorted?.kind==='work'?sorted:null;
      if(differs||work?.questions.length){setCard({kind:'work',draft:{text:said,sorted:work,messages:0,notes:[],from,differs}});return;}
      try{await hand({title:work?.title||shortTitle(said),content:said,submission_key:createClientId(),project_id:from.project},from,[]);}
      catch(error){if(!onLost(error))toast('没有交出去，再试一次',{tone:'error'});}
    };
    window.addEventListener(CONTINUE_WORK,go);return()=>window.removeEventListener(CONTINUE_WORK,go);
  });
  const tips=page==='award'&&focused&&!text.trim()?TIPS:[];
  return <div ref={box} className="page-composer" data-card={card||away?'':undefined} data-away={away||undefined} inert={away} onFocus={event=>{/* 点「继续聊」不算在输入，不然提示冒出来会把它顶开 */if(!(event.target as Element).closest('.asked-chats'))setFocused(true);}} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget)){setFocused(false);if(!text.trim()&&!looking)setDay('');}}}>
    {card?<Suspense fallback={null}>{card.kind==='work'?<HandOff draft={card.draft} chat={null} owner={user.id} projects={projects} projectId={card.draft.from?.project??null} onAsk={card.draft.from?undefined:ask} onCancel={back} onLost={onLost}
        onStart={order=>hand(order,card.draft.from)}/>
      :card.kind==='project'?<ProjectCard ask={card.ask} me={user} onClose={saved=>{if(saved)setText('');back();}} onAsk={said=>{setCard(null);if(said)onAsk({text:said,files:[],selection:model.selection});else requestAnimationFrame(()=>field()?.focus());}}/>
      :<ArrangeCard key={card.items.map(item=>item.title).join()} items={card.items} text={text} me={user} ai={works} selection={model.selection} onDone={()=>{clear();onStarted();}} onAsk={ask} onCancel={started=>{if(started)clear();else back();}} onMore={work=>{clear();onMore(work);}}/>}</Suspense>
    :<>{asked.length>0&&!away&&<AskedChats page={page} rows={asked} unread={unread} onOpen={onContinue}/>}
      {tips.length>0&&<div className="page-composer__tips">{tips.map(tip=><button key={tip} type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>{setText(tip);field()?.focus();}}>{tip}</button>)}</div>}
      {talk?.line&&!away&&<div className="page-composer__on"><span>{talk.stop?'正在改这一句：':'改这一句：'}{talk.line}</span><button type="button" aria-label={talk.stop?'停止':'不改了'} onClick={talk.stop??talk.clear}>{talk.stop?<em>停止</em>:<X size={16}/>}</button></div>}
      <Composer place="page" placeholder={talk?talk.hint:award?award.hint:day?`${day.slice(5)} 要做的事`:HINT[page][phone?1:0]} value={text} onChange={setText} onSubmit={()=>void submit()} busy={looking} readOnly={looking}
        fileControl={files.control(looking)} modelControl={model.control(looking)} files={files.chips||undefined}/></>}
    {files.panel}
  </div>;
}
