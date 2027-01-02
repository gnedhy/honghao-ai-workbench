import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {BrainDialog} from '../brain/BrainDialog';
import {BrainGraph} from '../brain/BrainGraph';
import {changeKnowledge,keyOf,listKnowledge,listLinks,placeKey,placesOf,quoteOf,readKnowledge,removeKnowledge,shapeOf,whereOf,type Change,type Knowledge,type KnowledgeMore,type Link} from '../brain/brainData';
import {dayText} from '../chat/fileFacts';
import {LibraryChips} from '../chat/LibraryCards';
import {Marked} from '../chat/Marked';
import {Blank} from '../components/Blank';
import {LibraryTabs} from '../components/LibraryTabs';
import {useLibraryNav} from '../components/libraryNav';
import {PageFind} from '../components/PageFind';
import {AskFound} from '../components/pageFindSlot';
import {useSheetMode} from '../components/sheet';
import {toast} from '../components/Toaster';
import {TopBar,type ScreenChromeProps} from '../components/TopBar';
import {ChevronDown,Folder,List,Network,Search,Seal} from '../icons';
import '../chat/fileLibrary.css';
import '../chat/plugins.css';
import '../components/textField.css';
import '../brain/brain.css';

const MINE='personal/我的',PUBLIC='public',FIRST=8;
type Failure={kind:'off'|'closed'|'broken';text:string};
const statusOf=(error:unknown)=>(error as {status?:number}).status;
const sayWhy=(error:unknown)=>error instanceof Error&&error.message||'没有存上，再试一次';

/** 封面按内容来：几步、一问一答，或者一句话 */
function Cover({row}:{row:Knowledge}){
  const {lead,steps,answer}=shapeOf(row),bare=(text:string)=>text.replace(/。$/,'');
  if(steps)return <span className="brain-cover"><span className="brain-cover__page">{steps.slice(0,3).map((step,index)=><span key={index}><i>{index+1}</i>{bare(step)}</span>)}</span></span>;
  if(answer)return <span className="brain-cover is-qa"><span>{answer[0]}</span><span>{answer[1]}</span></span>;
  return <span className="brain-cover is-text"><b>{bare(lead)}</b></span>;
}

function Row({row,mine,find='',onOpen,onUse}:{row:Knowledge;mine?:boolean;find?:string;onOpen:()=>void;onUse?:()=>void}){
  const lead=shapeOf(row).lead,from=mine?'':whereOf(row),day=dayText(row.updated_at);
  return <article className="library-row brain-row" data-old={row.remark||undefined}><button type="button" aria-label={`打开${row.title}`} onClick={onOpen}>
    <span><b><i><Marked text={row.title} find={find}/></i>{row.status==='official'&&<Seal size={18} role="img" aria-label="正式口径"/>}</b><small className="is-lead"><Marked text={lead} find={find}/></small><small className="is-from">{[from,day].filter(Boolean).join(' · ')}</small></span>
    {row.remark&&<em className="is-old">{row.remark.split('：')[0]}</em>}{from&&<em className="is-where">{from}</em>}<em className="is-day">{day}</em></button>
    {onUse&&<button type="button" className="library-quick" onClick={onUse}>用它提问</button>}</article>;
}

/** 第二大脑：先看重点和最新的，图谱是另一种看法。内容由 AI 从聊天里整理，这里能看、能用，负责人能改。 */
export function KnowledgeScreen({owner,openId,onOpened,onUse,onChat,onAsk,onAccessLost,...chrome}:ScreenChromeProps&{
  owner:string;/** 从搜索点过来，要打开哪一条 */openId:string;onOpened:()=>void;/** 带着它开一段新聊天；没开聊天就没有 */onUse?:(quote:string)=>void;onChat?:(conversation:string)=>void;onAsk?:(text:string)=>void;onAccessLost:(error:unknown)=>unknown;
}){
  const nav=useLibraryNav(),phone=useSheetMode(),[local,setLocal]=useState(''),query=nav?.query??local,setQuery=nav?.setQuery??setLocal,find=query.trim(),words=find.toLowerCase();
  const [all,setAll]=useState<Knowledge[]|null>(null),[off,setOff]=useState<Knowledge[]>([]),[links,setLinks]=useState<Link[]>([]),[failure,setFailure]=useState<Failure|null>(null),[turn,setTurn]=useState(0);
  const lost=useRef(onAccessLost);useEffect(()=>{lost.current=onAccessLost;});
  const again=useCallback(()=>setTurn(value=>value+1),[]);
  useEffect(()=>{window.addEventListener('focus',again);return()=>window.removeEventListener('focus',again);},[again]);
  useEffect(()=>{
    const stop=new AbortController();
    void (async()=>{
      const [rows,lines]=await Promise.all([listKnowledge(owner,stop.signal),listLinks(owner,stop.signal).catch(()=>[])]);
      setAll(rows);setLinks(lines);setFailure(null);
      if(rows.some(row=>row.can_edit&&row.layer!=='personal')||turn)setOff((await listKnowledge(owner,stop.signal,'?stopped=true')).filter(row=>row.status==='stopped'&&row.layer!=='personal'));
    })().catch(error=>{
      if(stop.signal.aborted)return;const status=statusOf(error);
      if(status===404)setFailure({kind:'off',text:''});else if(status===403)setFailure({kind:'closed',text:''});else if(!lost.current(error))setFailure({kind:'broken',text:sayWhy(error)});
    });
    return()=>stop.abort();
  },[owner,turn]);

  // 删自己的先收起来，等「撤销」过去再真的删；离开这一页时马上删
  const [hidden,setHidden]=useState<string[]>([]),leaving=useRef(new Map<string,number>());
  const drop=useCallback((id:string)=>{const timer=leaving.current.get(id);if(timer===undefined)return;clearTimeout(timer);leaving.current.delete(id);return removeKnowledge(owner,id).catch(error=>{if(!lost.current(error)&&statusOf(error)!==404){setHidden(rows=>rows.filter(row=>row!==id));toast('没有删掉，再试一次',{tone:'error'});}});},[owner]);
  useEffect(()=>{const waiting=leaving.current,flush=()=>{for(const id of [...waiting.keys()])void drop(id);};window.addEventListener('pagehide',flush);return()=>{window.removeEventListener('pagehide',flush);flush();};},[drop]);

  const rows=useMemo(()=>all?.filter(row=>!hidden.includes(row.id))??[],[all,hidden]);
  const places=useMemo(()=>placesOf([...rows,...off]),[rows,off]);
  const [place,setPlace]=useState(PUBLIC),[graph,setGraph]=useState(false),[more,setMore]=useState(false),[folded,setFolded]=useState(true),[move,setMove]=useState({key:0,by:0});
  const at=place===PUBLIC||place===MINE||places.some(row=>row.id===place)?place:PUBLIC,mine=at===MINE;
  const inside=(row:Knowledge)=>at===PUBLIC?row.layer!=='personal':placeKey(row)===at,count=(id:string)=>rows.filter(row=>id===PUBLIC?row.layer!=='personal':placeKey(row)===id).length;
  const turnTo=()=>setMove(last=>({key:last.key+1,by:2}));
  const look=(id:string|null)=>{setPlace(id!);setMore(false);if(query)setQuery('');turnTo();};
  const swap=()=>{if(!graph&&query)setQuery('');setGraph(!graph);turnTo();};
  const showing=graph&&!find; // 打字就回到列表里找

  // —— 点开一条 ——
  const [open,setOpen]=useState(''),[detail,setDetail]=useState<KnowledgeMore|null>(null),[busy,setBusy]=useState(false),row=rows.find(item=>item.id===open);
  useEffect(()=>{if(openId){setOpen(openId);onOpened();}},[openId,onOpened]);
  useEffect(()=>{
    if(!open)return;const stop=new AbortController();setDetail(null);
    readKnowledge(owner,open,stop.signal).then(setDetail,error=>{if(stop.signal.aborted||lost.current(error))return;if(statusOf(error)===404){setOpen('');toast('这条刚停用或删掉了',{tone:'info'});again();}});
    return()=>stop.abort();
  },[owner,open,again]);
  const close=useCallback(()=>setOpen(''),[]);
  const put=(next:KnowledgeMore)=>{setAll(old=>{const rest=old?.filter(item=>item.id!==next.id)??[],same=old?.find(item=>item.id===next.id);return same&&same.version===next.version?old!.map(item=>item.id===next.id?next:item):next.status==='stopped'?rest:[next,...rest];});setDetail(old=>old?.id===next.id?next:old);};
  const save=async(target:Knowledge,change:Change)=>{
    try{const next=await changeKnowledge(owner,target,change);put(next);again();return next;}
    catch(error){if(!lost.current(error)){toast(statusOf(error)===409?'别人刚改过，已经换成最新的':sayWhy(error),{tone:'error'});if(statusOf(error)===409)again();}return null;}
  };
  const undo=(action:()=>Promise<unknown>)=>({action:{label:'撤销',onClick:()=>void action()}});
  const change=async(target:Knowledge,wanted:Change)=>{
    setBusy(true);const next=await save(target,wanted);setBusy(false);if(!next)return false;
    if(wanted.pinned!==undefined){const out=next.unpinned;if(out)toast(`「${out.title}」换下来了`,undo(async()=>{const other=await readKnowledge(owner,out.id).catch(()=>null);await save(next,{pinned:false});if(other)await save(other,{pinned:true});}));}
    else if(wanted.status)toast('定为正式口径了，AI 优先用它',undo(()=>save(next,{status:target.status})));
    else toast('改好了，AI 从现在起按新的答',undo(()=>save(next,{title:target.title,body:target.body})));
    return true;
  };
  const stop=async(target:Knowledge)=>{setBusy(true);const next=await save(target,{status:'stopped'});setBusy(false);if(!next)return;setOpen('');toast(`停用了「${target.title}」`,undo(async()=>{const back=await save(next,{status:target.status});if(back&&target.pinned)await save(back,{pinned:true});}));};
  const bringBack=async(target:Knowledge)=>{
    const before=(await readKnowledge(owner,target.id).catch(()=>null))?.history?.find(past=>past.status!=='stopped')?.status??'verified';
    if(await save(target,{status:before})){setOff(old=>old.filter(item=>item.id!==target.id));toast('恢复了');}
  };
  const remove=(target:Knowledge)=>{
    setOpen('');setHidden(old=>[...old,target.id]);leaving.current.set(target.id,window.setTimeout(()=>void drop(target.id),6000));
    toast(`删掉了「${target.title}」`,{action:{label:'撤销',onClick:()=>{clearTimeout(leaving.current.get(target.id));leaving.current.delete(target.id);setHidden(old=>old.filter(id=>id!==target.id));}}});
  };
  const take=onUse&&((target:Knowledge)=>{setOpen('');onUse(quoteOf(target));});
  const related=row?links.flatMap(({one,other,reason})=>{const id=one===row.id?other:other===row.id?one:'',found=id&&rows.find(item=>item.id===id);return found?[{row:found,reason}]:[];}):[];

  const list=(some:Knowledge[],own=false)=><div className="library-list">{some.map(item=><Row key={item.id} row={item} mine={own} find={find} onOpen={()=>setOpen(item.id)} onUse={take&&(()=>take(item))}/>)}</div>;
  const box=(title:string,text:string,icon=<Folder size={24}/>,action?:React.ReactNode)=><div className="library-box"><Blank whole={!find} icon={icon} title={title} action={action}>{text}</Blank></div>;
  const body=()=>{
    if(find){
      const hits=rows.filter(item=>[item.title,item.body,item.topic,item.place].join('\n').toLowerCase().includes(words));
      return hits.length?<section className="library-group"><h3>找到<em>{hits.length}</em></h3>{list(hits)}</section>
        :box(`没有找到「${find}」`,onAsk?'换个词试试，也可以直接问 AI':'换个词试试',<Search size={24}/>,onAsk&&<AskFound find={find} onAsk={onAsk}/>);
    }
    const some=rows.filter(inside),stopped=off.filter(inside);
    if(mine)return some.length?[...new Set(some.map(item=>item.topic))].map(topic=><section key={topic} className="library-group"><h3>{topic||'其他'}</h3>{list(some.filter(item=>item.topic===topic),true)}</section>)
      :box('今晚开始记','照常和 AI 聊天就行。每晚 10 点，AI 会把有用的做法整理到这里');
    const keys=keyOf(some,at===PUBLIC);
    return <>
      {!some.length&&box('这里还没有知识','同事聊天里有用的做法，过几天会整理到这里')}
      {keys.length>0&&<section className="library-group"><h3>重点知识<span className="brain-seal"><Seal size={18}/>正式口径</span></h3><div className="brain-cards">{keys.map(item=><button key={item.id} type="button" className="brain-card" onClick={()=>setOpen(item.id)}><Cover row={item}/>
        <span className="brain-card__name"><b>{item.title}</b><Seal size={18} role="img" aria-label="正式口径"/><small>{whereOf(item)}</small></span></button>)}</div></section>}
      {some.length>0&&<section className="library-group"><h3>最新知识</h3>{list(more?some:some.slice(0,FIRST))}{!more&&some.length>FIRST&&<button type="button" className="brain-more" onClick={()=>setMore(true)}>再看 {some.length-FIRST} 条<ChevronDown size={16}/></button>}</section>}
      {stopped.length>0&&<section><button type="button" className="brain-more is-left" aria-expanded={!folded} onClick={()=>setFolded(!folded)}>停用的 {stopped.length} 条<ChevronDown size={16}/></button>
        {!folded&&<div className="library-list">{stopped.map(item=><article key={item.id} className="library-row brain-row is-off"><div><span><b><i>{item.title}</i></b><small className="is-lead">AI 不再用它回答</small></span></div><button type="button" className="library-quick" onClick={()=>void bringBack(item)}>恢复</button></article>)}</div>}</section>}
    </>;
  };
  const view=showing?'回到知识列表':'看图谱';
  return <main className="app-main library-page brain-page">
    <TopBar {...chrome} title="资料库" tabs={<LibraryTabs/>}
      action={rows.length>0?<button type="button" className="icon-button library-view" aria-label={view} title={view} onClick={swap}>{showing?<List size={20}/>:<Network size={20}/>}</button>:undefined}/>
    <div className="library-body library-files">
      {failure&&!all?failure.kind==='off'?box('第二大脑还没启用','启用以后，AI 会把聊天里有用的做法整理到这里'):failure.kind==='closed'?box('还没给你开通第二大脑','需要的话，找管理员开通'):box('知识没有读出来',failure.text,<Search size={24}/>,<button type="button" onClick={again}>再试</button>)
        :!all?<div className="library-wait" role="status" aria-label="正在读取知识"><div className="brain-cards">{[0,1,2].map(index=><i key={index} className="brain-card"/>)}</div></div>
        :<>{!showing&&<LibraryChips label="看哪里的知识" value={at} onChange={look} items={[{id:PUBLIC,label:'公共',count:count(PUBLIC)},...places.map(item=>({id:item.id,label:item.label,count:count(item.id)})),{id:MINE,label:'我的',count:count(MINE),apart:true}]}/>}
          <div key={move.key} className="library-move" data-by={move.by}>{showing?<BrainGraph rows={rows} links={links} phone={phone} onOpen={setOpen} onUse={take}/>:body()}</div></>}
    </div>
    <PageFind placeholder="搜知识，或问一句" value={query} onChange={setQuery}/>
    {row&&<BrainDialog row={row} more={detail?.id===row.id?detail:null} related={related} busy={busy} onOpen={setOpen} onClose={close} onChange={wanted=>change(row,wanted)} onStop={()=>void stop(row)} onRemove={()=>remove(row)} onUse={take&&(()=>take(row))} onChat={onChat}/>}
  </main>;
}
