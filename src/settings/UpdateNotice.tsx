import {useEffect,useRef,useState} from 'react';
import {fetchJson} from '../api';
import {createClientId} from '../clientId';
import type {ChangelogEntry} from '../components/changelogOrder';
import {useSheetMode} from '../components/sheet';
import {ChevronRight,X} from '../icons';
import {Dialog} from './frame';
import {Find} from './PersonAccess';
import {reasonOf,say,sayBad} from './stack';
import {Picks} from './ui';

type Person={id:string;name:string;department:string;departments:string[];features:string[]};
export type SentNotice={id:string;day:string;title:string;text:string;audience:string;people:number;missed:string[];by:string;at:string};
export type NoticeDesk={can_send:boolean;can_test:boolean;people:Person[];departments:{id:string;name:string;parent:string}[];features:{id:string;name:string}[];sent:SentNotice[]};
const PATH='/api/admin/update-notices',LOCAL='user:',MOST=24;
const post=<T,>(path:string,body:unknown,signal?:AbortSignal)=>fetchJson<T>(PATH+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
export const readNoticeDesk=(signal?:AbortSignal)=>fetchJson<NoticeDesk>(PATH,{signal});
const dated=(at:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric'}).format(new Date(at)).replace('/',' 月 ')+' 日';
/** 「今天发给 46 人」 */
export const sentLine=({at,people}:SentNotice)=>`${dated(at)===dated(new Date().toISOString())?'今天':`${dated(at)}`}发给 ${people} 人`;

type How='all'|'some'|'feature';
type Draft={notice:{title:string;text:string}|null;told:number[];how:How|'';departments:string[];people:string[];features:string[]};
/** 关掉再打开，改过的内容和选的人还在；发出去以后清掉 */
const drafts=new Map<string,Draft>();
/** 把一版更新发给同事：挑讲哪些，AI 写好能改，再选发给谁。改过的内容不会被 AI 盖掉。 */
export function UpdateNotice({entry,desk,onSent,onClose}:{entry:ChangelogEntry;desk:NoticeDesk;onSent:()=>void;onClose:()=>void}) {
  const [id]=useState(()=>createClientId()),was=useState(()=>drafts.get(entry.date))[0],[told,setTold]=useState(was?.told??[]),[notice,setNotice]=useState(was?.notice??{title:'',text:''});
  const [writing,setWriting]=useState<'ai'|'done'|'failed'|'mine'>(was?.notice?'mine':'ai'),[turn,setTurn]=useState(0),mine=useRef(Boolean(was?.notice)),stopper=useRef<AbortController|null>(null);
  const [how,setHow]=useState<How|''>(was?.how??''),[departments,setDepartments]=useState(was?.departments??[]),[people,setPeople]=useState(was?.people??[]),[features,setFeatures]=useState(was?.features??[]),[query,setQuery]=useState('');
  const [busy,setBusy]=useState<''|'test'|'send'>(''),[sure,setSure]=useState(false);
  const key=told.join();
  useEffect(()=>{
    if(mine.current)return;
    const groups=entry.groups.filter((_,at)=>!key||key.split(',').includes(String(at))),stop=new AbortController();stopper.current=stop;
    setWriting('ai');
    setNotice({title:groups.length===1?groups[0].title:`搭子${entry.version?` ${entry.version}`:''} 更新了`,text:groups.flatMap(group=>group.items.map(([title])=>title)).join('，').slice(0,160)+'。'});
    const timer=setTimeout(()=>void post<{title:string;text:string}>('/draft',{updates:groups.map(group=>`${group.title}\n${group.items.map(lines=>`- ${lines.join('：')}`).join('\n')}`).join('\n\n').slice(0,8000)},stop.signal)
      .then(next=>{setNotice(next);setWriting('done');},()=>{if(!stop.signal.aborted)setWriting('failed');}),300);
    return()=>{clearTimeout(timer);stop.abort();};
  },[key,turn,entry]);
  const sent=useRef(false);
  useEffect(()=>{if(!sent.current)drafts.set(entry.date,{notice:writing==='mine'?notice:null,told,how,departments,people,features});},[entry.date,writing,notice,told,how,departments,people,features]);
  const edit=(next:Partial<typeof notice>)=>{mine.current=true;stopper.current?.abort();setWriting('mine');setNotice({...notice,...next});};
  const rewrite=()=>{mine.current=false;setTurn(value=>value+1);};
  const flip=(list:string[],value:string)=>list.includes(value)?list.filter(item=>item!==value):[...list,value];
  const to=desk.people.filter(row=>how==='all'||how==='some'&&(people.includes(row.id)||row.departments.some(item=>departments.includes(item)))||how==='feature'&&row.features.some(item=>features.includes(item)));
  const alone=to.filter(row=>row.id.startsWith(LOCAL)).length,blank=!notice.title.trim()||!notice.text.trim();
  const body={day:entry.date,title:notice.title.trim(),text:notice.text.trim()};
  const word=query.trim().toLocaleLowerCase(),has=(text:string)=>text.toLocaleLowerCase().includes(word);
  const names=new Map<string,number>();desk.people.forEach(row=>names.set(row.name,(names.get(row.name)??0)+1));
  const found=[...desk.departments.filter(row=>word?has(row.name):departments.includes(row.id)).map(row=>({id:`d${row.id}`,label:row.name,title:row.parent,on:departments.includes(row.id)})),
    ...desk.people.filter(row=>word?has(row.name):people.includes(row.id)).map(row=>({id:`p${row.id}`,label:(names.get(row.name)??0)>1?`${row.name}，${row.department||'未分配部门'}`:row.name,title:row.department,on:people.includes(row.id)}))];
  // 手机上搜的时候把这一段顶到上面，结果不会压在底部按钮下面；结果或上面的内容变了也一样
  const whom=useRef<HTMLElement>(null),finding=useSheetMode()&&!!word;
  useEffect(()=>{if(finding)whom.current?.scrollIntoView({block:'start'});},[finding,found.length,notice.text]);
  const test=async()=>{setBusy('test');try{await post('/test',body);say('已发到你的企业微信，标题带「测试」');}catch(reason){sayBad(reasonOf(reason,'没有发出去，再试一次'));}finally{setBusy('');}};
  const send=async()=>{
    setBusy('send');
    try{
      const {people:count,missed}=await post<{people:number;missed:string[]}>('',{id,...body,everyone:how==='all',departments:how==='some'?departments:[],people:how==='some'?people:[],features:how==='feature'?features:[]});
      if(missed.length)sayBad(`发给了 ${count} 人，其中 ${missed.slice(0,3).join('、')}${missed.length>3?`等 ${missed.length} 人`:''}没有收到`);else say(`发给了 ${count} 人`);
      sent.current=true;drafts.delete(entry.date);onSent();
    }catch(reason){sayBad(reasonOf(reason,'没有发出去，再试一次'));setSure(false);}finally{setBusy('');}
  };
  const line=!desk.can_send?'还没有接企业微信，发不了':sure?`发给 ${to.length} 人，发出后不能撤回`:!to.length?'还没有选发给谁':`发给 ${to.length} 人，${alone?`${alone} 人没有企业微信，只在铃铛里收到`:'铃铛里也有一条'}`;
  return <Dialog width={776} busy={!!busy} onClose={onClose} className="un" title={<>通知同事<button type="button" className="sx-icon" aria-label="关闭" disabled={!!busy} onClick={onClose}><X size={20}/></button></>}
    acts={<><span role="status">{line}</span>{sure?<button type="button" className="sx-btn" disabled={!!busy} onClick={()=>setSure(false)}>再想想</button>:<button type="button" className="sx-btn" title={desk.can_test?'只发给你自己':'你的账号没有绑定企业微信'} disabled={!desk.can_test||!!busy||blank||writing==='ai'} onClick={()=>void test()}>{busy==='test'?'正在发':'先试发'}</button>}
      <button type="button" className="sx-btn is-main" disabled={!desk.can_send||!!busy||blank||!to.length||writing==='ai'} onClick={()=>sure?void send():setSure(true)}>{busy==='send'?'正在发':sure?'确定发送':'发送'}</button></>}>
    <div className="un-body"><div inert={sure}>
      {entry.groups.length>1&&<section><h4>讲哪些更新</h4><Picks label="讲哪些更新" items={[{id:'',label:'全部',on:!told.length},...entry.groups.map((group,at)=>({id:String(at),label:group.title,on:told.includes(at)}))]} onToggle={value=>setTold(value===''?[]:flip(told.map(String),value).map(Number).sort((a,b)=>a-b))}/></section>}
      <section><h4>内容<small role="status">{{ai:'AI 正在写',done:'AI 写好了，可以改',failed:'AI 没写成，先放了日志里的话',mine:''}[writing]}</small>{(writing==='mine'||writing==='failed')&&<button type="button" className="pe-try" onClick={rewrite}>让 AI 重写</button>}</h4>
        <div className="pe-letter" data-thinking={writing==='ai'||undefined}><input aria-label="通知标题" maxLength={60} value={notice.title} onChange={event=>edit({title:event.target.value})}/></div>
        <div className="pe-letter" data-thinking={writing==='ai'||undefined}><textarea aria-label="通知内容" rows={3} maxLength={300} value={notice.text} onChange={event=>edit({text:event.target.value})}/></div></section>
      <section ref={whom}><h4>发给谁</h4><Picks label="发给谁" items={[{id:'all',label:'全员',on:how==='all'},{id:'some',label:'部门或同事',on:how==='some'},{id:'feature',label:'能用某个功能的人',on:how==='feature'}]} onToggle={value=>setHow(value as How)}/>
        {how==='feature'&&<Picks label="哪个功能" items={desk.features.map(item=>({id:item.id,label:item.name,on:features.includes(item.id)}))} onToggle={value=>setFeatures(flip(features,value))}/>}
        {how==='some'&&<><Find focus label="搜部门或同事" value={query} onChange={setQuery}/>{found.length>0?<Picks label="部门和同事" items={word?found.slice(0,MOST):found} onToggle={value=>value[0]==='d'?setDepartments(flip(departments,value.slice(1))):setPeople(flip(people,value.slice(1)))}/>:null}{word&&found.length>MOST&&<p className="pe-note">还有 {found.length-MOST} 个没列出来，名字再写全一点</p>}{!found.length&&word&&<p className="pe-note">没有叫这个名字的</p>}</>}</section>
    </div><aside><small>同事在企业微信收到</small><div><b>{notice.title||'标题'}</b><p>{notice.text||'内容'}</p><span>看更新<ChevronRight size={16} aria-hidden="true"/></span></div></aside></div>
  </Dialog>;
}

/** 这一版发过哪几次、发给了谁。 */
export const SentList=({name,rows,onClose}:{name:string;rows:SentNotice[];onClose:()=>void})=><Dialog width={440} title={`${name} 发过的通知`} onClose={onClose} acts={<button type="button" className="sx-btn" onClick={onClose}>关闭</button>}>
  <div className="un-sent">{rows.map(row=><section key={row.id}><b>{row.title}</b><p>{row.text}</p><small>{[sentLine(row),row.audience,`${row.by}发的`].join(' · ')}</small>{row.missed.length>0&&<small data-bad>没收到：{row.missed.join('、')}</small>}</section>)}</div></Dialog>;
