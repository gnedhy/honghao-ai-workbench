// 要补材料的人：提报管理顶上右边那一块，和点开后的完整名单。提醒发到企业微信，点开直接补。
import {useEffect,useRef,useState} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {toast} from '../components/Toaster';
import {useSheetMode} from '../components/sheet';
import {markSeen,useNews,useStay,type NewsFilled} from '../workbenchNews';
import {airWrite,loadAir,shortTime,type AirPeriod,type AirSubmission} from './airesultsData';
import {cx,useAct,useSure} from './airesultsKit';
import {useLoad} from './airesultsPeople';

type Entry={id:string;code:string|null;name:string;status:'draft'|'submitted';lacking:string[];filled:string[]};
type Owner={owner_user_id:string|null;owner_name:string;department:string;owner_wecom_userid:string|null;reminded_at:string|null;message:string;items:Entry[]};
type Follow={can_remind:boolean;reasons:Record<string,string>;total:number;owners:Owner[]};
const keyOf=(owner:Owner)=>owner.owner_user_id??owner.owner_name;
const blocked=(owner:Owner)=>!owner.owner_user_id?'没有账号':!owner.owner_wecom_userid?'没绑定企业微信':'';
/** 一句话说缺什么，几样只写第一样。 */
const SHORT:Record<string,string>={草稿:'还没交',附件:'缺成果文件',佐证:'缺截图',说明:'说明太短'};
export const lackText=(item:Pick<Entry,'status'|'lacking'>)=>item.status==='draft'?'还没交':SHORT[item.lacking[0]]??item.lacking[0]??'';
const nameOf=(owner:Owner)=>{const first=owner.items[0]?.name||'还没写名称';return owner.items.length>1?`${first}等 ${owner.items.length} 项`:first;};

/** 名单和发提醒放在一起，顶上那一块和弹窗用同一份。 */
export function useFollow(period:AirPeriod|null,items:AirSubmission[]){
 const active=period?.stage==='collecting'?period:null,list=useLoad<Follow>(active?`/periods/${active.id}/followups`:null,items),data=list.data,{busy,act}=useAct(),[skipped,setSkipped]=useState<Record<string,string>>({}),[words,setWords]=useState<Record<string,string>>({});
 const news=useNews(),fresh=active&&news?.filled_period===active.id?news.filled:[],newest=fresh[0]?.at??'',known=useRef(newest);
 useEffect(()=>{if(newest>known.current){known.current=newest;void loadAir();}},[newest]);
 const owners=data?.owners??[],waiting=new Set(owners.flatMap(owner=>owner.items.map(item=>item.id)));
 // 催过以后补齐的，看到了才算看过；又改回缺的不算
 const filled=useStay(fresh,(row:NewsFilled)=>row.id).filter(row=>!waiting.has(row.id)||fresh.includes(row));
 const text=(owner:Owner)=>words[keyOf(owner)]??owner.message,left=owners.filter(owner=>!blocked(owner)&&!owner.reminded_at);
 const send=(to:Owner[])=>act('remind','没有发出去',async()=>{const result=await airWrite<Follow&{sent:string[];skipped:{owner_user_id:string;owner_name:string;reason:string}[]}>('POST',`/periods/${active!.id}/followups/remind`,{items:to.map(owner=>({owner_user_id:owner.owner_user_id,message:text(owner).trim()||owner.message}))});
  list.set(result);setSkipped(now=>({...Object.fromEntries(Object.entries(now).filter(([id])=>!result.sent.includes(id))),...Object.fromEntries(result.skipped.map(x=>[x.owner_user_id,x.reason]))}));
  if(result.sent.length)toast(to.length>1?`提醒了 ${result.sent.length} 个人`:`提醒了${to[0].owner_name}`);if(result.skipped.length)toast(`${result.skipped.map(x=>x.owner_name).join('、')}没有收到：${result.skipped[0].reason}`,{tone:'error'});});
 const lackOf=(id:string)=>{const item=owners.flatMap(owner=>owner.items).find(row=>row.id===id);return item&&item.status==='submitted'?lackText(item):'';};
 return {data,error:list.error,reload:list.reload,owners,left,filled,fresh,text,setText:(owner:Owner,value:string)=>setWords(now=>({...now,[keyOf(owner)]:value})),send,busy:!!busy,lackOf,why:(owner:Owner)=>blocked(owner)||skipped[keyOf(owner)]||''};
}
export type FollowList=ReturnType<typeof useFollow>;

function Remind({owner,follow}:{owner:Owner;follow:FollowList}){
 const why=follow.why(owner);
 if(blocked(owner)||why&&!owner.reminded_at)return <em className="aw-said" title={why}>{why}</em>;
 return owner.reminded_at?<em className="aw-said" title={`${shortTime(owner.reminded_at)} 提醒过`}>提醒过</em>:<button type="button" className="aw-tell0" disabled={follow.busy||!follow.data?.can_remind} title={follow.data?.can_remind?undefined:'还没有接企业微信，发不了提醒'} onClick={()=>void follow.send([owner])}>提醒</button>;
}
/** 顶上右边：前三个人，其余点开看。 */
export function FollowCard({follow,onOpen}:{follow:FollowList;onOpen:(key:string)=>void}){
 const [sure,ask]=useSure(),{owners,left,filled}=follow,n=owners.length;
 const all=()=>ask({title:`提醒这 ${left.length} 个人？`,text:`${left.slice(0,6).map(owner=>owner.owner_name).join('、')}${left.length>6?`等 ${left.length} 个人`:''}会在企业微信收到一条，发出后不能撤回。`,ok:'发提醒',run:()=>follow.send(left)});
 return <div className="aw-side"><h3>{n?`${n} 人要补材料`:'都补齐了'}</h3><div>{owners.slice(0,3).map(owner=><div key={keyOf(owner)} className="aw-who0"><button type="button" aria-haspopup="dialog" onClick={()=>onOpen(keyOf(owner))}><b>{owner.owner_name}<i className="aw-lack">{lackText(owner.items[0])}</i></b><small>{nameOf(owner)}</small></button><Remind owner={owner} follow={follow}/></div>)}
   {!n&&filled.slice(0,3).map(row=><div key={row.id} className="aw-who0"><span><b>{row.owner}</b><small>{row.name||'还没写名称'}，{row.text}</small></span></div>)}</div>
  <div className="aw-foot0"><button type="button" aria-haspopup="dialog" onClick={()=>onOpen('')}>{n?`全部 ${n} 人`:'看刚补好的'}{n>0&&filled.length>0&&`，${filled.length} 项刚补好`}</button>{n>0&&<button type="button" className={cx('aw-b',left.length>0&&'is-main')} disabled={!left.length||follow.busy||!follow.data?.can_remind} title={follow.data?.can_remind?undefined:'还没有接企业微信，发不了提醒'} onClick={all}>{left.length?'一起提醒':'都提醒过了'}</button>}</div>{sure}</div>;
}

const Words=({owner,follow}:{owner:Owner;follow:FollowList})=><textarea className="aw-grow" aria-label={`发给${owner.owner_name}的话`} maxLength={512} readOnly={!!owner.reminded_at||!!blocked(owner)} value={follow.text(owner)} onChange={e=>follow.setText(owner,e.target.value)}/>;
export function FollowPane({follow,start,onItem,onClose}:{follow:FollowList;/** 先看谁 */start:string;onItem:(id:string)=>void;onClose:()=>void}){
 const phone=useSheetMode(),{owners,left,filled,fresh}=follow,[on,setOn]=useState(start||(phone?'':owners[0]?keyOf(owners[0]):'')),picked=owners.find(owner=>keyOf(owner)===on);
 const unseen=JSON.stringify(Object.fromEntries(filled.filter(row=>fresh.some(x=>x.id===row.id&&x.at===row.at)).map(row=>[row.id,row.at])));
 useEffect(()=>{if(unseen!=='{}'&&!document.hidden)void markSeen('done',JSON.parse(unseen));},[unseen]);
 const groups=[['缺材料',owners.filter(owner=>owner.items.some(item=>item.status==='submitted'))],['写了没交',owners.filter(owner=>owner.items.every(item=>item.status==='draft'))]] as const;
 const row=(owner:Owner)=>{const key=keyOf(owner),open=on===key;return <div key={key} className={cx('aw-p0',open&&'on')}><div><button type="button" aria-pressed={open} onClick={()=>setOn(phone&&open?'':key)}><span><b>{owner.owner_name}</b><small>{nameOf(owner)}</small></span><i className="aw-lack">{lackText(owner.items.find(item=>item.status==='submitted')??owner.items[0])}</i></button><Remind owner={owner} follow={follow}/></div>{phone&&open&&<Words owner={owner} follow={follow}/>}</div>;};
 return <DialogPane label="要补材料的" className="aw-d aw-remind" onClose={onClose} header={close=><><b>要补材料的</b><em>{owners.length} 人</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>
  {close=><><div className="pane__body aw-body" tabIndex={-1}><div><div className="aw-people">{groups.map(([name,list])=>list.length>0&&<section key={name}><h4>{name}</h4>{list.map(row)}</section>)}
    {filled.length>0&&<section><h4>刚补好</h4>{filled.map(item=><div key={item.id} className="aw-p0"><div><button type="button" onClick={()=>{close();onItem(item.id);}}><span><b>{item.owner}</b><small>{item.name||'还没写名称'}</small></span></button><em className="aw-said">{item.text}</em></div></div>)}</section>}
    {!owners.length&&!filled.length&&<p className="aw-note">现在没有要补材料的。</p>}</div>
   {!phone&&picked&&<div className="aw-side"><h3>{picked.owner_name}会收到</h3><div className="aw-letter"><Words key={on} owner={picked} follow={follow}/><span>去补充</span></div>
    <p className="aw-note">{picked.reminded_at?`${shortTime(picked.reminded_at)} 提醒过了。`:follow.why(picked)||'按缺的材料自动写好，点文字可以改。'}</p>
    <div className="aw-picks">{picked.items.map(item=><button key={item.id} type="button" onClick={()=>{close();onItem(item.id);}}>看「{item.name||'还没写名称'}」</button>)}</div></div>}</div></div>
   <footer className="aw-foot1"><small>提醒发到企业微信，点开直接补</small><button type="button" className={cx('aw-b',left.length>0&&'is-main')} disabled={!left.length||follow.busy||!follow.data?.can_remind} onClick={()=>void follow.send(left)}>{left.length?`一起提醒 ${left.length} 人`:'都提醒过了'}</button></footer></>}</DialogPane>;
}
