import {useCallback,useEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import {emptyFeedbackDraft,type FeedbackDraft} from '../appFeedback';
import {Talk,Pencil,Search} from '../icons';
import {Answer,One,STATUSES,TONES,Write,firstLine,request,when,type Feedback,type Status} from '../settings/FeedbackPages';
import {reasonOf,say,sayBad} from '../settings/stack';
import {Btn,Card,Chips,GoRow,Nothing,Reading,State,Tag,Title,Trouble} from '../settings/ui';
import type {CurrentUser} from '../types';
import {DiscardChangesDialog,useUnloadGuard} from './Interaction';
import {PillMenu} from './MoreMenu';
import {toast} from './Toaster';
import {Window} from './Window';
import './feedback.css';

type View={name:'list'}|{name:'new'}|{name:'one';row:Feedback}|{name:'answer';row:Feedback};
type Filter='全部'|Status|'有帮助'|'需改进'|'mine';
const PAGE=50;

/** 意见反馈：看处理得怎么样、写一条；管理员在这里处理，也看大家对回答的评价。 */
export function FeedbackDialog({currentUser:me,chatEnabled,context,version,onClose,onUnreadChanged,draft,onDraftChange}:{
  currentUser:CurrentUser;chatEnabled:boolean;context:string;version:string;onClose:()=>void;onUnreadChanged:()=>void;draft:FeedbackDraft;onDraftChange:Dispatch<SetStateAction<FeedbackDraft>>;
}) {
  const admin=me.is_system_admin,drafted=!!(draft.text||draft.image||draft.kind!=='问题反馈');
  const [view,setView]=useState<View>({name:'list'}),[answers,setAnswers]=useState(false),[busy,setBusy]=useState(false);
  const [records,setRecords]=useState<Feedback[]|null>(null),[more,setMore]=useState(false),[failed,setFailed]=useState(''),[again,setAgain]=useState(0),[filter,setFilter]=useState<Filter>('全部');
  const life=useRef<AbortController|null>(null),answer=useRef<((leave:boolean)=>void)|null>(null),[asking,setAsking]=useState(false),dirty=useRef(false),[unsaved,setUnsaved]=useState(false),reading=useRef<AbortController|null>(null);
  useEffect(()=>{const controller=new AbortController();life.current=controller;return()=>controller.abort();},[]);
  useUnloadGuard(unsaved);
  const mark=useCallback((value:boolean)=>{dirty.current=value;setUnsaved(value);},[]);
  const vote=answers?filter==='有帮助'?'up':filter==='需改进'?'down':'all':'';
  const load=useCallback(async(from=0)=>{
    reading.current?.abort();const controller=new AbortController();reading.current=controller;
    // 被后一次读取顶替的这一次不算失败
    const rows=await request<Feedback[]>(vote?`/answers?offset=${from}&vote=${vote}`:'','GET',undefined,controller.signal).catch(reason=>{if(controller.signal.aborted)return [];throw reason;});
    if(controller.signal.aborted)return [];
    setMore(!!vote&&rows.length>=PAGE);setRecords(current=>from&&current?[...current,...rows.filter(row=>!current.some(item=>item.id===row.id))]:rows);
    return rows;
  },[vote]);
  useEffect(()=>{let live=true;setRecords(null);setFailed('');void load().catch(reason=>{if(live)setFailed(reasonOf(reason,'没有读出来，再试一次'));});return()=>{live=false;reading.current?.abort();};},[load,again]);
  const guard=()=>!dirty.current||new Promise<boolean>(done=>{answer.current=done;setAsking(true);}),reply=(leave:boolean)=>{setAsking(false);if(leave)mark(false);answer.current?.(leave);};
  const back=async()=>{if(await guard()){setView({name:'list'});void load().catch(reason=>{/* 列表留着刚才的；还没有列表时才说 */if(!records)setFailed(reasonOf(reason,'没有读出来，再试一次'));});}};
  const mine=(row:Feedback)=>row.owner_id===me.id;
  const open=(row:Feedback)=>{
    if(answers){setView({name:'answer',row});return;}
    setView({name:'one',row});
    if(row.unread)void request(`/${encodeURIComponent(row.id)}/read`,'POST',{revision:row.revision},life.current?.signal).then(()=>{setRecords(current=>current?.map(item=>item.id===row.id&&item.revision===row.revision?{...item,unread:false}:item)??null);onUnreadChanged();}).catch(()=>{if(!life.current?.signal.aborted)sayBad('没记成看过了，提醒还留着');});
  };
  const change=(row:Feedback)=>{setRecords(current=>current?.map(item=>item.id===row.id?{...item,...row}:item)??null);setView(current=>current.name==='one'?{name:'one',row}:current);};
  const drop=()=>{const kept=draft;onDraftChange(emptyFeedbackDraft);setView({name:'list'});if(kept.text||kept.image)toast('草稿清掉了',{action:{label:'撤销',onClick:()=>onDraftChange(kept)}});};
  // 没看过的放前面
  const rows=(records??[]).filter(row=>(admin||mine(row))&&(answers||filter==='全部'||(filter==='mine'?mine(row):row.status===filter))).sort((a,b)=>answers?0:Number(b.unread)-Number(a.unread));
  const title=view.name==='list'?admin?'大家的反馈':'意见反馈':view.name==='new'?'写反馈':view.name==='answer'?'对回答的评价':firstLine(view.row.text)||'反馈';
  const picker=<PillMenu label="筛选反馈" align="r" text="筛选" value={filter} options={[{value:'全部',label:'全部'},...(answers?['有帮助','需改进']:STATUSES).map(value=>({value,label:value})),...(admin&&!answers?[{value:'mine',label:'只看我提的'}]:[])]} onSelect={value=>setFilter(value as Filter)}/>;
  const line=(row:Feedback)=><GoRow key={row.id} plain title={firstLine(answers&&row.question||row.text)||row.kind} onClick={()=>open(row)}
    note={[!answers&&(row.kind==='功能建议'?'建议':'问题'),admin&&!mine(row)&&row.owner_name,when(row.created_at)].filter(Boolean).join(' · ')}
    value={<>{!answers&&row.unread&&<Tag>{mine(row)?'有结果了':'新的'}</Tag>}{answers?<State tone={row.kind==='有帮助'?'done':'wait'}>{row.kind==='有帮助'?row.kind:row.reason||row.kind}</State>:<State tone={TONES[row.status]}>{row.status}</State>}</>}/>;
  const list=()=><>
    {admin&&chatEnabled&&<Chips label="反馈分类" value={answers?'b':'a'} items={[{id:'a',label:'问题和建议'},{id:'b',label:'对回答的评价'}]} onChange={id=>{setFilter('全部');setAnswers(id==='b');}}/>}
    {!answers&&<button type="button" className="fk-write" onClick={()=>setView({name:'new'})}><Pencil size={22} aria-hidden="true"/><span><b>{drafted?'接着写上次的':'说说遇到的问题，或想要什么'}</b><small>{drafted?firstLine(draft.text).slice(0,30)||'还没写内容':'会带上你现在的页面和版本'}</small></span></button>}
    <Title action={picker}>{filter==='mine'?'我提的':filter}{records&&<em className="fk-count">{rows.length}{more?'+':''}</em>}</Title>
    {failed?<Trouble onAction={()=>setAgain(value=>value+1)}>{failed}</Trouble>:!records?<Reading>正在读取反馈</Reading>:rows.length?<Card>{rows.map(line)}</Card>
      :filter!=='全部'?<Nothing icon={Search} title="这里没有反馈" note="换个条件看看"><Btn onClick={()=>setFilter('全部')}>看全部</Btn></Nothing>
      :<Nothing icon={Talk} title={answers?'还没有人评价回答':'还没有反馈'} note={answers?'在聊天的回答下面点有帮助或需改进，会出现在这里':undefined}/>}
    {more&&records&&<div className="st-more"><Btn onClick={()=>void load(records.length).catch(reason=>sayBad(reasonOf(reason,'没有读出来，再试一次')))}>看更早的</Btn></div>}
  </>;
  return <Window title={title} label="意见反馈" className="window--mid" busy={busy} guard={guard} onClose={onClose} onBack={view.name==='list'?undefined:()=>void back()}>{close=><>
    <div className="window__body st-page fk" key={view.name}>
      {view.name==='list'&&list()}
      {view.name==='new'&&<Write {...{draft,onDraftChange,context,version,busy,setBusy,life}} onDrop={drop} onSent={()=>{onDraftChange(emptyFeedbackDraft);say('收到了，有结果会通知你');onUnreadChanged();setFilter('全部');setView({name:'list'});void load().catch(()=>close());}}/>}
      {view.name==='one'&&<One key={view.row.id} row={view.row} {...{me,busy,setBusy,mark,life}} load={()=>load()} onChange={row=>{change(row);onUnreadChanged();}}/>}
      {view.name==='answer'&&<Answer key={view.row.id} row={view.row} {...{busy,setBusy,mark,life}} onLost={message=>{mark(false);setView({name:'list'});setRecords(null);setFailed(message);}}/>}
    </div>
    {asking&&<DiscardChangesDialog title="放弃没保存的修改？" confirmLabel="放弃修改" cancelLabel="继续编辑" description="离开以后，刚改的不会保留。" onCancel={()=>reply(false)} onDiscard={()=>reply(true)}/>}
  </>}</Window>;
}
