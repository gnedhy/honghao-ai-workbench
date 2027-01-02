import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {fetchJson,saveWorkManagementState,workspaceJson} from '../api';
import {useCardShape} from '../chat/cardMotion';
import {useCardState} from '../chat/heldCard';
import {keepSignal,sortSentence,type ArrangeItem,type WecomAsk} from '../chat/useChatWork';
import {said,useWecomLink,WecomScan} from '../chat/wecomScan';
import {createClientId} from '../clientId';
import {PluginIcon} from '../components/PluginIcon';
import {toast} from '../components/Toaster';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {ArrowUp,AskArrow,Check,ChevronDown,ChevronRight,X} from '../icons';
import {lessMotion} from '../motion';
import type {CurrentUser} from '../types';
import {dayIn} from './projectSay';
import {Calendar} from './workManagementDates';
import {addDays,beijingDay,mondayOf} from './workManagementProgress';
import {blank,dayLabel,dayText,toApi,WORK_SAVED} from './workManagementShared';
import '../chat/chatWork.css';
import '../components/projectPill.css';
import './arrangeCard.css';

type Item={title:string;begin:string;end:string;place?:string;all_day?:boolean;url?:string;why?:string};
type Person={id:string;name:string;department:string};
type Guest={said:string;picks:Person[];/** 选定的是哪位；空着就是还没选 */id:string;failed:boolean;off?:boolean};
type Free={slots:string[];wanted:{begin:string;free:boolean;busy:string[]}|null};

const today=()=>beijingDay(new Date());
const week=(day:string)=>'周'+'一二三四五六日'[(new Date(day).getUTCDay()+6)%7];
/** 这天、这几天怎么叫；没有现成叫法的返回空 */
function called(begin:string,end:string){
  const now=today(),monday=mondayOf(now),far=Math.round((Date.parse(begin)-Date.parse(now))/86400000);
  if(begin===end)return ({[-1]:'昨天',0:'今天',1:'明天',2:'后天'} as Record<number,string>)[far]??'';
  const step=(Date.parse(begin)-Date.parse(monday))/604800000;
  return end===addDays(begin,6)||end===addDays(begin,4)?({[-1]:'上周',0:'本周',1:'下周'} as Record<number,string>)[step]??'':begin===addDays(now,-29)&&end===now?'最近一个月':'';
}
/** 离得近的不写年份 */
const nearText=(day:string)=>Math.abs(Date.parse(day)-Date.parse(today()))<300*86400000?dayText(day).replace(/^\d+年/,''):dayText(day);
const spanText=(begin:string,end:string)=>begin===end?dayLabel(begin):`${nearText(begin)}到${begin.slice(0,7)===end.slice(0,7)?Number(end.slice(8))+'日':nearText(end)}`;
/** 约会议的时间：今天明天直接说，一周里写周几，再远写日期 */
const slotText=(slot:string)=>{const day=slot.slice(0,10);return `${called(day,day)||(day<=addDays(today(),6)?week(day):nearText(day))} ${slot.slice(11)}`;};
const howLong=(minutes:number)=>minutes%60?minutes<60?`${minutes} 分钟`:`${Math.floor(minutes/60)} 小时 ${minutes%60} 分`:`${minutes/60} 小时`;
/** 「周三下午两点半」「1月6日 14:30」是什么时候；没说哪天就用 day */
function momentIn(text:string,day:string){
  const clock=text.match(/(\d{1,2})[:：](\d{2})/),spoken=text.match(/(\d{1,2}|[一二两三四五六七八九十]{1,3})点(半|(\d{1,2})分?)?/);if(!clock&&!spoken)return '';
  const number=(word:string)=>/^\d+$/.test(word)?Number(word):[...word].reduce((sum,one)=>one==='十'?(sum||1)*10:sum+('一二三四五六七八九'.indexOf(one)+1||2),0);
  let hour=number(clock?clock[1]:spoken![1]);const minute=clock?Number(clock[2]):spoken![2]==='半'?30:Number(spoken![3]??0);
  if(hour<12&&/下午|晚上|傍晚|中午/.test(text)||hour<7&&!/早|凌晨|上午/.test(text))hour+=12;
  const at=dayIn(text.replace(clock?.[0]??spoken![0],''))||day;
  return hour>23||minute>59||!at?'':`${at} ${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}`;
}

/** 一个会记成待办是什么样：哪天的会就哪天截止，几点、有谁、在哪写进要求 */
const todoOf=(title:string,day:string,time:string,minutes:number,people:string[],place:string)=>({title:title.trim()||'开会',due:day,
  note:[time&&`${time} 开始，${howLong(minutes)}`,people.length&&`参加的人：${people.join('、')}`,place.trim()&&`地点：${place.trim()}`].filter(Boolean).join('。')});
type Todo=ReturnType<typeof todoOf>;

/** 主页上问企业微信的事：看日程、找纪要就地列出来，约会议看一眼再约；还没连的先连。 */
export default function WecomAskCard({ask,text,me,onLead,onAsk,onChange,onTodo,onCancel,onDone}:{/** 不约会议，只记成待办；没有待办权限的不给 */onTodo?:(item:ArrangeItem)=>void;ask:WecomAsk;text:string;me:CurrentUser;/** 卡片上面那句 */onLead:(text:string)=>void;onAsk:()=>void;/** 补了一句，重新认出来的 */onChange:(ask:WecomAsk)=>void;
  /** keep：原话放回输入框接着改 */onCancel:(keep:boolean)=>void;onDone:()=>void}) {
  const link=useWecomLink(me.id),on=link.state?.state==='connected',box=useRef<HTMLElement>(null),line=useRef<HTMLInputElement>(null),[more,setMore]=useState(''),[adding,setAdding]=useState(false),[error,setError]=useState('');
  const told=useRef(''),todo=useRef<Todo|null>(null);
  const swap=ask.what==='meet'&&onTodo&&<button type="button" className="source-link" onClick={()=>{keepSignal(me.id,'wecom','cancel',ask.title,[{what:'改成待办',was:ask.what,now:'待办'}]);
    onTodo({...(todo.current??todoOf(ask.title,ask.begin===ask.end?ask.begin:'',ask.time,ask.minutes,ask.people,ask.place)),said:'我',owner_id:me.id,likely:[],project_id:null,priority:''});}}>改成待办</button>;
  useCardShape(box);
  useEffect(()=>{const input=line.current;if(input&&matchMedia('(hover:hover)').matches)input.focus({preventScroll:true});else box.current?.focus({preventScroll:true});},[]);
  const tell=useRef(onLead);tell.current=onLead;
  // 内容查到以后卡片变高，跟着长开，不跳一下
  const tall=useRef(0);
  useLayoutEffect(()=>{
    const card=box.current?.querySelector<HTMLElement>('.hand-off__card');if(!card)return;
    const watch=new ResizeObserver(()=>{const now=card.offsetHeight,was=tall.current;if(card.getAnimations().length)return;tall.current=now;
      if(was&&Math.abs(now-was)>24&&!lessMotion())card.animate([{height:was+'px',overflow:'hidden'},{height:now+'px',overflow:'hidden'}],{duration:280,easing:'cubic-bezier(.22,1,.36,1)'});});
    watch.observe(card);return()=>watch.disconnect();
  },[]);
  const add=async()=>{
    const extra=more.trim();if(!extra||adding)return;setAdding(true);setError('');
    const sorted=await sortSentence(`${told.current||text}\n补充：${extra}`,me.id,'',true).catch(()=>null);setAdding(false);
    if(sorted?.kind==='wecom'&&sorted.wecom)onChange(sorted.wecom);else setError('这句没有补进去，换个说法再试一次。');
  };
  const askLine=(words:string)=>{setMore(words);requestAnimationFrame(()=>line.current?.focus());};
  const off=Boolean(link.state)&&!on;
  useEffect(()=>{if(link.lost)tell.current('现在查不了企业微信');else if(off)tell.current(ask.what==='meet'?'连上企业微信就能约':'连上企业微信就能查');},[off,link.lost,ask.what]);
  const close=<button type="button" className="icon-button wecom-ask__close" aria-label="收起" data-tooltip="收起" onClick={()=>onCancel(false)}><X size={20}/></button>;
  return <><section ref={box} tabIndex={-1} className="hand-off arrange wecom-ask" role="dialog" aria-label="企业微信" onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented){event.preventDefault();event.stopPropagation();onCancel(true);}}}>
    <div className="hand-off__card">
      {on?ask.what==='meet'?<Meet ask={ask} me={me} told={told} todo={todo} swap={swap} onLead={onLead} onLine={askLine} onCancel={()=>onCancel(true)} onDone={onDone}/>:<Look ask={ask} owner={me.id} close={close} onLead={onLead}/>
        :off?<><Top name="企业微信">{swap||null}</Top><p className="wecom-ask__title">先{link.way==='scan'?'扫码':''}连一次</p>
          <p>{link.way==='none'?'手机上要在企业微信里打开搭子才能连，也可以到电脑上扫码。':<>连的是你自己的账号，连好后接着{ask.what==='meet'?'约':'查'}「{text}」。</>}</p>
          <footer>{link.way==='none'?<button type="button" className="secondary-button" onClick={()=>onCancel(true)}>知道了</button>:<><button type="button" className="secondary-button" onClick={()=>onCancel(true)}>取消</button><button type="button" className="primary-button" onClick={()=>void link.connect()}>{link.way==='tap'?'连接':'扫码连接'}</button></>}</footer></>
        :<><Top name="企业微信">{close}</Top>{link.lost?<p role="alert">网络可能断了。<button type="button" className="source-link" onClick={link.retry}>重试</button></p>:<Wait/>}</>}
      {error&&<p role="alert">{error}</p>}
    </div>
    <div className="hand-off__row"><label data-on={more.trim()?'':undefined}><input ref={line} type="text" enterKeyHint="send" aria-label="再补一句" placeholder={adding?'正在补进卡片':'再补一句'} maxLength={1000} value={adding?'':more} readOnly={adding} onChange={event=>setMore(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();void add();}}}/>
        <button type="button" aria-label="补进卡片" disabled={adding||!more.trim()} onClick={()=>void add()}><ArrowUp size={18}/></button></label>
      <button type="button" title={text} onClick={()=>{keepSignal(me.id,'wecom','ask',ask.title,[{what:'查什么',was:ask.what,now:''}]);onAsk();}}><AskArrow size={20} aria-hidden="true"/>去提问</button></div>
  </section><WecomScan link={link}/></>;
}
const Top=({name,children}:{name?:string;children?:ReactNode})=><div className="hand-off__top"><PluginIcon name="企业微信" kind="link"/>{name&&<span>{name}</span>}{children??<i/>}</div>;
const Wait=()=><p className="wecom-ask__wait" role="status"><i className="pane-spin" aria-hidden="true"/>正在查企业微信</p>;

const PARTS:Record<string,[string,string]>={上午:['00:00','12:00'],下午:['12:00','18:00'],晚上:['18:00','24:00']};
/** 全天的、跨到这一段里的都算 */
const within=(item:Item,part:string)=>{const [from,to]=PARTS[part],begin=item.begin.slice(11,16);return item.all_day||begin<to&&(begin>=from||item.end.slice(0,10)>item.begin.slice(0,10)||item.end.slice(11,16)>from);};
/** 看日程、找纪要：换一段时间就地重查。 */
function Look({ask,owner,close,onLead}:{ask:WecomAsk;owner:string;close:ReactNode;onLead:(text:string)=>void}){
  const notes=ask.what==='notes',[[begin,end],setSpan]=useCardState<[string,string]>(ask,'span',()=>[ask.begin,ask.end]),[found,setFound]=useCardState<{of:string;items:Item[];partly:boolean}|null>(ask,'found',()=>null);
  const [wrong,setWrong]=useState(''),[turn,setTurn]=useState(0),[more,setMore]=useState(false),of=`${begin}/${end}`,ready=found?.of===of,word=called(begin,end);
  const tell=useRef(onLead);tell.current=onLead;const keep=useRef(setFound);keep.current=setFound;
  useEffect(()=>{
    if(ready)return;
    const stop=new AbortController();setWrong('');tell.current('正在查企业微信');
    void fetchJson<{items:Item[];partly:boolean}>('/api/wecom/look',{...workspaceJson('POST',{what:ask.what,begin,end,title:ask.title},owner),signal:stop.signal})
      .then(rows=>keep.current({of,...rows}),reason=>{if(!stop.signal.aborted)setWrong(said(reason));});
    return()=>stop.abort();
  },[of,begin,end,ask,owner,ready,turn]);
  const [whole,setWhole]=useCardState(ask,'whole',()=>false),part=!whole&&!notes&&ask.part&&begin===ask.begin&&end===ask.end?ask.part:'';
  const all=ready?found.items:[],items=part?all.filter(item=>within(item,part)):all,when=(word||(begin===end?nearText(begin):'这几天'))+part,open=items.filter(item=>item.url).length;
  const lead=wrong?'这次没有查到':!ready?'':notes?open?`找到 ${open} 份纪要，点开看原文`:items.length?`${when}的会都没有能看的纪要`:`${when}没有${ask.title?`和「${ask.title}」有关的会`:'开过会'}`:items.length?`${when}有 ${items.length} 个会`:`${when}没有会`;
  useEffect(()=>{if(lead)tell.current(lead);},[lead]);
  const now=today(),monday=mondayOf(now),spans:[string,string,string][]=notes?[['本周',monday,addDays(monday,6)],['上周',addDays(monday,-7),addDays(monday,-1)],['最近一个月',addDays(now,-29),now]]
    :[['今天',now,now],['明天',addDays(now,1),addDays(now,1)],['后天',addDays(now,2),addDays(now,2)],['本周',monday,addDays(monday,6)],['下周',addDays(monday,7),addDays(monday,13)]];
  const shut=(element:Element)=>{const menu=element.closest('details');if(menu)menu.open=false;};
  return <><Top><div className="project-pill"><span>
      <WorkbenchOptionMenu label="看哪几天" className={`project-pill__menu ${more?'wm-dates quick-day':''}`} value={of} options={spans.map(([label,from,to])=>({value:`${from}/${to}`,label}))} onSelect={value=>setSpan(value.split('/') as [string,string])} onOpen={()=>setMore(false)} keepOpenOnContentChange
        display={<><span>{[word,spanText(begin,end)].filter(Boolean).join('，')+part}</span><ChevronDown size={14}/></>} footer={more?undefined:<button type="button" data-option="more" onClick={()=>setMore(true)}>选别的日期</button>}>
        {more?<div className="wm-cal" onClick={event=>{if((event.target as Element).closest('[data-day]'))shut(event.currentTarget);}}><Calendar start={begin} end={end} focus={begin} onPick={day=>setSpan([day,day])}/></div>:undefined}
      </WorkbenchOptionMenu></span></div>{close}</Top>
    {wrong?<p role="alert">{wrong} <button type="button" className="source-link" onClick={()=>setTurn(count=>count+1)}>重试</button></p>:!ready?<Wait/>
      :items.length?<ul className="wecom-ask__list">{items.map((item,index)=>{
        const day=item.begin.slice(0,10),body=<>{!notes&&<time>{item.all_day?'全天':item.begin.slice(11,16)}{!item.all_day&&item.end&&<small>{item.end.slice(11,16)}</small>}</time>}
          <span><b>{item.title}</b><small>{notes?[`${dayLabel(day)}，${item.begin.slice(11,16)}`,item.why].filter(Boolean).join('，'):[begin===end?'':dayLabel(day),item.place||'没写地点'].filter(Boolean).join('，')}</small></span>{item.url&&<ChevronRight size={16} aria-hidden="true"/>}</>;
        return <li key={index}>{item.url?<a href={item.url} target="_blank" rel="noreferrer">{body}</a>:<div data-off={notes||undefined}>{body}</div>}</li>;})}</ul>
      :<p className="wecom-ask__wait">{notes?'换一段时间再找。':'换一天看看。'}</p>}
    {all.length>items.length&&<p><button type="button" className="source-link" onClick={()=>setWhole(true)}>看全天，还有 {all.length-items.length} 个</button></p>}
    {ready&&found.partly&&<p>有一部分没有读到，可能不全。</p>}
  </>;
}

/** 约会议：先认人，再找大家都有空的时间，点了「约会议」才真的约。 */
function Meet({ask,me,told,todo,swap,onLead,onLine,onCancel,onDone}:{ask:WecomAsk;me:CurrentUser;/** 补一句时带上卡片上现在的样子 */told:{current:string};/** 记成待办的样子；没说几点的，不拿推荐的时间当真 */todo:{current:Todo|null};/** 「改成待办」，没有待办权限的不给 */swap:ReactNode;onLead:(text:string)=>void;onLine:(words:string)=>void;onCancel:()=>void;onDone:()=>void}){
  const [title,setTitle]=useCardState(ask,'title',()=>ask.title),[place,setPlace]=useCardState(ask,'place',()=>ask.place),[minutes,setMinutes]=useCardState(ask,'minutes',()=>ask.minutes);
  const [guests,setGuests]=useCardState<Guest[]|null>(ask,'guests',()=>ask.people.length?null:[]),[self,setSelf]=useCardState(ask,'self',()=>''),[key]=useCardState(ask,'key',createClientId),[also,setAlso]=useCardState(ask,'also',()=>false);
  const [free,setFree]=useCardState<{of:string;value:Free}|null>(ask,'free',()=>null),[slot,setSlot]=useCardState(ask,'slot',()=>''),[own,setOwn]=useCardState(ask,'own',()=>''),[clash,setClash]=useState<string[]|null>([]);
  const [writing,setWriting]=useState<string|null>(null),[wrong,setWrong]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[stuck,setStuck]=useState(false),[turn,setTurn]=useState(0),sending=useRef(false);
  const tell=useRef(onLead);tell.current=onLead;
  const post=<T,>(path:string,body:unknown,signal?:AbortSignal)=>fetchJson<T>('/api/wecom/'+path,{...workspaceJson('POST',body,me.id),signal});
  // 找人、找时间只看真正变了的几样，其余用最新的
  const now=useRef({known:false,all:[] as string[],minutes,post,setGuests,setSelf,setFree,setSlot});Object.assign(now.current,{known:Boolean(self||guests?.some(guest=>!guest.failed)),minutes,post,setGuests,setSelf,setFree,setSlot});
  useEffect(()=>{
    if(now.current.known)return;
    const stop=new AbortController();setWrong('');tell.current('正在找人和时间');
    void now.current.post<{people:{said:string;picks:Person[];failed:boolean}[];me:string}>('people',{people:ask.people},stop.signal)
      .then(found=>{now.current.setSelf(found.me||'-');now.current.setGuests(found.people.map(one=>({...one,id:one.picks.length===1?one.picks[0].id:''})));},reason=>{if(!stop.signal.aborted)setWrong(said(reason));});
    return()=>stop.abort();
  },[ask,turn]);
  const coming=(guests??[]).filter(guest=>!guest.off),open=coming.find(guest=>!guest.id),ids=coming.map(guest=>guest.id).filter(Boolean),all=[...ids,...(self&&self!=='-'?[self]:[])];
  const personOf=(guest:Guest)=>guest.picks.find(person=>person.id===guest.id),names=coming.map(guest=>personOf(guest)?.name??guest.said),others=coming.filter(guest=>guest.id!==self).map(guest=>personOf(guest)?.name??guest.said),of=JSON.stringify([all,minutes]);
  const settled=Boolean(guests&&self&&!open),ready=free?.of===of;now.current.all=all;
  useEffect(()=>{
    if(!settled||ready)return;
    const {all,minutes,post}=now.current;if(!all.length){now.current.setFree({of,value:{slots:[],wanted:null}});return;}
    const stop=new AbortController();setWrong('');
    void post<Free>('free',{people:all,begin:ask.begin,end:ask.end,minutes,time:ask.time},stop.signal).then(value=>{
      now.current.setFree({of,value});now.current.setSlot(old=>value.wanted?value.wanted.free?value.wanted.begin:'':value.slots.includes(old)?old:value.slots[0]??'');
    },reason=>{if(!stop.signal.aborted)setWrong(said(reason));});
    return()=>stop.abort();
  },[settled,ready,of,ask,turn]);
  // 自己写的时间，换了人或时长都重新看一遍有没有空
  useEffect(()=>{
    if(!own||!settled)return;
    const {all,minutes,post}=now.current;if(!all.length){setClash([]);return;}
    const stop=new AbortController();setClash(null);
    void post<Free>('free',{people:all,begin:own.slice(0,10),end:own.slice(0,10),minutes,time:own.slice(11)},stop.signal).then(value=>setClash(value.wanted&&!value.wanted.free?value.wanted.busy.length?value.wanted.busy:['有人']:[]),()=>{if(!stop.signal.aborted)setClash([]);});
    return()=>stop.abort();
  },[own,settled,of]);
  /** 谁没空；自己写「你」，放最前面 */
  const taken=(people:string[])=>[...(people.includes(me.display_name)?['你']:[]),...people.filter(name=>name!==me.display_name)].join('、')||'有人';
  const slots=ready?free.value.slots:[],wanted=ready?free.value.wanted:null,chosen=own||slot;
  const lead=wrong?'没有查到大家的空闲时间':!guests||!self?'':open?open.failed?`没查到「${open.said}」，再试一次`:open.picks.length?`有${open.picks.length===2?"两":` ${open.picks.length} `}位${open.said}，先选是哪位`:`没找到「${open.said}」，写全名再找`
    :!ready?'正在找都有空的时间':own?!clash?'正在看这个时间有没有空':clash.length?`${slotText(own)}，${taken(clash)}没空`:'整理好了，看一眼就可以约':wanted&&!wanted.free?`${slotText(wanted.begin)}，${taken(wanted.busy)}没空，换一个`:wanted?'这个时间都有空，看一眼就可以约'
    :slots.length?`${others.length>2?`你和这 ${others.length} 位`:['你',...others].join('、').replace(/、(?=[^、]*$)/,'和')}${others.length?'都':''}有空的时间，挑一个`:'没找到都有空的时间，自己写一个';
  useEffect(()=>{if(lead)tell.current(lead);},[lead]);
  told.current=`约${names.join('、')||'人'}开会，名字是「${title||'还没起'}」，${chosen?`${chosen} 开始`:ask.begin?`${ask.begin} 到 ${ask.end}`:'时间没定'}，${minutes} 分钟${place?`，地点 ${place}`:''}。`;
  const picked=own||(ask.time||slot!==slots[0]?slot:'');
  todo.current=todoOf(title,picked.slice(0,10)||(ask.begin===ask.end?ask.begin:''),picked.slice(11),minutes,others,place);
  const change=(at:number,patch:Partial<Guest>)=>setGuests(rows=>rows?.map((row,index)=>index===at?{...row,...patch}:row)??null);
  const write=()=>{
    const words=(writing??'').trim();setWriting(null);if(!words)return;
    const at=momentIn(words,(chosen||ask.begin||today()).slice(0,10));
    if(!at)return void setError('没看出是什么时候，写成「周三 14:30」这样。');
    if(at.slice(0,10)<today())return void setError('这个时间已经过了，换一个。');
    setError('');setOwn(at);
  };
  const meet=async()=>{
    if(sending.current||!chosen||!title.trim())return;sending.current=true;setBusy(true);setError('');
    try{
      const made=await post<{state:'done'|'failed'|'unknown';message:string}>('meetings',{key,title:title.trim(),begin:chosen,minutes,people:ids,place:place.trim()});
      if(made.state==='done'){
        // 会已经约好，待办没记上只提醒一句
        const item=also&&todoOf(title,chosen.slice(0,10),chosen.slice(11),minutes,others,place);
        const kept=item&&await saveWorkManagementState([toApi({...blank(item.due),title:item.title,note:item.note,ownerUserId:me.id})],[]).then(()=>{window.dispatchEvent(new Event(WORK_SAVED));return true;},()=>false);
        toast(`会约好了，${slotText(chosen)}。${kept?'待办也记了一条。':item?'待办没有记上，自己补一条。':''}`,{tone:item&&!kept?'info':'success'});onDone();return;
      }
      setError(made.state==='failed'?`没有约成：${made.message}`:made.message);setStuck(made.state==='unknown');
    }catch(reason){setError(said(reason));}
    finally{sending.current=false;setBusy(false);}
  };
  const again=<button type="button" className="source-link" onClick={()=>setTurn(count=>count+1)}>重试</button>;
  return <><Top name="约会议">{swap||null}</Top>
    <textarea className="hand-off__title" rows={1} aria-label="会议名字" placeholder="这个会叫什么" maxLength={80} value={title} disabled={busy} onKeyDown={event=>{if(event.key==='Enter')event.preventDefault();}} onChange={event=>setTitle(event.target.value.replace(/\n/g,''))}/>
    {wrong?<p role="alert">{wrong} {again}</p>:!guests||!self||settled&&!ready?<Wait/>:settled&&<fieldset disabled={busy} aria-label="什么时候">
      {slots.map(time=><button key={time} type="button" aria-pressed={!own&&slot===time} onClick={()=>{setSlot(time);setOwn('');setError('');}}>{slotText(time)}</button>)}
      {writing!==null?<input autoFocus type="text" enterKeyHint="done" aria-label="自己写时间" placeholder="周三 14:30" maxLength={40} value={writing} onChange={event=>setWriting(event.target.value)} onBlur={write} onKeyDown={event=>{if(event.nativeEvent.isComposing||event.key!=='Enter'&&event.key!=='Escape')return;event.preventDefault();event.stopPropagation();if(event.key==='Escape')setWriting(null);else write();}}/>
        :<button type="button" data-own="" aria-pressed={Boolean(own)} onClick={()=>setWriting(own?slotText(own):'')}>{own?slotText(own):'补充'}</button>}</fieldset>}
    <dl>
      {coming.map(guest=>{const at=guests!.indexOf(guest);return guest.picks.length!==1&&!guest.failed?<div key={guest.said}><dt>{guest.picks.length?`哪位${guest.said}`:guest.said}</dt><dd><div className="arrange__who" role="group" aria-label={`哪位${guest.said}`}>
        {guest.picks.slice(0,3).map((person,_,rows)=><button key={person.id} type="button" disabled={busy} aria-pressed={guest.id===person.id} onClick={()=>change(at,{id:person.id})}>{rows.every(row=>row.name===person.name)?person.department||person.name:person.name}</button>)}
        {!guest.picks.length&&<><button type="button" onClick={()=>change(at,{off:true})}>不请</button><button type="button" onClick={()=>onLine(`${guest.said}的全名是`)}>写全名</button></>}</div></dd></div>:null;})}
      <div><dt>参加的人</dt><dd data-menu-end><WorkbenchOptionMenu label="参加的人" value="" disabled={busy||!guests} options={(guests??[]).map((guest,at)=>({value:String(at),label:personOf(guest)?.name??guest.said,description:personOf(guest)?.department||undefined,icon:guest.off?<i className="wecom-ask__blank"/>:<Check size={18}/>}))} onSelect={at=>change(Number(at),{off:!guests![Number(at)].off})}
        footer={<button type="button" data-option="more" onClick={event=>{const menu=event.currentTarget.closest('details');if(menu)menu.open=false;onLine('再请上');}}>再请一位</button>} display={<><span>{names.length?names.slice(0,3).join('、')+(names.length>3?`等 ${names.length} 位`:''):'只有你'}</span><ChevronDown size={16} aria-hidden="true"/></>}/></dd></div>
      <div><dt>时长</dt><dd data-menu-end><WorkbenchOptionMenu label="开多久" value={String(minutes)} disabled={busy} options={[...new Set([30,45,60,90,120,minutes])].sort((a,b)=>a-b).map(value=>({value:String(value),label:howLong(value)}))} onSelect={value=>setMinutes(Number(value))} display={<><span>{howLong(minutes)}</span><ChevronDown size={16} aria-hidden="true"/></>}/></dd></div>
      <div><dt>地点</dt><dd><input type="text" className="wecom-ask__place" aria-label="地点" placeholder="没写" maxLength={40} value={place} disabled={busy} onChange={event=>setPlace(event.target.value)}/></dd></div>
      {swap&&<div><dt>待办也记一条</dt><dd><button type="button" className="arrange__on" role="switch" aria-checked={also} aria-label="待办也记一条" disabled={busy} onClick={()=>setAlso(!also)}><i className="plugin-track"/></button></dd></div>}
    </dl>
    {open?.failed&&<p role="alert">{open.said}没有查到。{again}</p>}
    {error&&<p role="alert">{error}</p>}
    <footer><button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>取消</button><button type="button" className="primary-button" disabled={busy||stuck||!settled||!chosen||Boolean(own)&&!clash||!title.trim()} onClick={()=>void meet()}>{busy?'正在约':'约会议'}</button></footer>
  </>;
}
