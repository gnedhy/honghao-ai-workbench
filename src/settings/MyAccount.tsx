import {useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type FormEvent,type KeyboardEvent,type ReactNode} from 'react';
import {changeMyPassword,fetchAIUsage,fetchPersonalProfile,resetMyPassword,updateMyAvatar} from '../api';
import {useUnloadGuard} from '../components/Interaction';
import {PASSWORD_MIN_LENGTH,newPasswordReady,passwordStrength} from '../components/NewPasswordFields';
import {PasswordField} from '../components/PasswordField';
import {useSheetMode} from '../components/sheet';
import {AVATAR_COUNT,UserAvatar,avatarUrl} from '../components/UserAvatar';
import {ArrowRight,Award,Brain,Check,ChevronRight,ClipboardCheck,FolderPlain,LayoutGrid,MessageCircle,Pencil,Plug,UsersRound,Zap,type LucideIcon} from '../icons';
import {ModuleAccess,workbenchAllowed} from '../moduleAccess';
import type {AIUsage,CurrentUser,PersonalProfile} from '../types';
import {accessItems} from './access';
import {Dialog,Fail,Hint,Seg,Sure,Wait,Warn} from './frame';
import {reasonOf,say} from './stack';
import './account.css';

export type AccountActions={onPasswordChanged:(message:string)=>void;beforePasswordChange:()=>Promise<boolean>;onLogout:()=>Promise<void>};
type Period='7'|'30'|'all';
const PERIODS=[{id:'7',label:'近 7 天'},{id:'30',label:'近 30 天'},{id:'all',label:'全部'}] as const;
const ICONS:Record<string,LucideIcon>={chat:MessageCircle,tasks:ClipboardCheck,library:FolderPlain,knowledge:Brain,skills:Zap,mcp:Plug,airesults:Award,workmanagement:UsersRound};

const Band=()=>{const brick=(x:number,y:number,wide=2)=><g key={`${x}-${y}`}>{Array.from({length:wide},(_,at)=><rect key={at} x={x+8+at*28} y={y-7} width="16" height="12" rx="3"/>)}<rect x={x} y={y} width={wide*28+4} height="28" rx="6"/></g>;
  return <svg className="ac-band" viewBox="0 0 360 88" preserveAspectRatio="xMidYMax slice" aria-hidden="true">{[[-20,64],[44,64,3],[136,64],[200,64,3],[292,64,3],[-6,32],[266,32],[330,32]].map(([x,y,wide])=>brick(x,y,wide))}</svg>;};
const Line=({name,note,value,off,onClick}:{name:string;note?:string;value?:string;off?:boolean;onClick?:()=>void})=>onClick||off?<button type="button" className="ac-line" disabled={off} onClick={onClick}><span>{name}{note&&<small>{note}</small>}</span>{!off&&<ChevronRight size={16} aria-hidden="true"/>}</button>:<div className="ac-line"><span>{name}</span><em title={value}>{value}</em></div>;

/** 我的账号：左边是谁、怎么登录，右边用了多少、开通了什么。 */
export function MyAccount({onUserChanged,onPasswordChanged,beforePasswordChange,onLogout}:AccountActions&{onUserChanged:(user:CurrentUser)=>void}) {
  // 企业微信里退出后会自动登录回来，所以这时不给退
  const inWecom=/wxwork/i.test(navigator.userAgent),phone=useSheetMode(),access=useContext(ModuleAccess),counted=access.chat||access.tasks;
  const [profile,setProfile]=useState<PersonalProfile|null>(null),[failed,setFailed]=useState(false),[reload,setReload]=useState(0),[open,setOpen]=useState<'avatar'|'password'|'leave'|null>(null);
  useEffect(()=>{const again=()=>setReload(value=>value+1);window.addEventListener('activation-grants-changed',again);return()=>window.removeEventListener('activation-grants-changed',again);},[]);
  useEffect(()=>{
    const controller=new AbortController();setFailed(false);
    void fetchPersonalProfile(controller.signal).then(data=>{if(!controller.signal.aborted){setProfile(data);onUserChanged(data);}}).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
    return()=>controller.abort();
  },[reload,onUserChanged]);
  const again=()=>setReload(value=>value+1);
  if(!profile)return <div className="sx-card sx-fill">{failed?<Fail title="账号信息无法读取" onAction={again}/>:<Wait/>}</div>;
  const benches={airesults:workbenchAllowed(profile,'airesults'),...(workbenchAllowed(profile,'workmanagement')&&{workmanagement:true})};
  const items=accessItems(access,id=>!!profile.running_modules?.includes(id),profile.scope_levels,profile.is_system_admin,benches);
  const acts=<>{profile.password_login!==false&&<Line name={profile.password_reset?'重设密码':'修改密码'} onClick={()=>setOpen('password')}/>}{inWecom?<Line off name="退出登录" note="企业微信登录，无需退出"/>:<Line name="退出登录" onClick={()=>setOpen('leave')}/>}</>;
  const role=[profile.is_system_admin&&'管理员',profile.is_ai&&'AI 账号'].filter(Boolean).join(' · ');
  return <div className="sx-page sx-page--fill">
    {failed&&<Warn action="重新加载" onAction={again}>最新账号信息无法读取，当前显示的是上次读取的内容。</Warn>}
    <div className="ac" data-short={!profile.is_system_admin||undefined}>
      <section className="sx-card ac-who"><Band/>
        <button type="button" className="ac-face" aria-label="更换头像" aria-haspopup="dialog" onClick={()=>setOpen('avatar')}><UserAvatar user={profile} className="sx-face"/><i><Pencil size={14} aria-hidden="true"/></i></button>
        <h3>{profile.display_name}</h3>{role&&<p>{role}</p>}
        <div className="ac-facts"><Line name="部门" value={profile.department||profile.departments?.find(item=>item.is_primary)?.name||'未设置'}/><Line name="账号" value={profile.username}/><Line name="登录方式" value={inWecom||profile.password_login===false?'企业微信':'账号和密码'}/></div>
        <small>姓名和部门由管理员维护</small>{!phone&&<div className="ac-acts">{acts}</div>}
      </section>
      <div className="ac-right">
        {counted&&<Usage user={profile.id} tasks={access.tasks}/>}
        <section className="sx-card ac-can"><header><h3>功能权限</h3><small>{profile.is_system_admin?'可管理账号、权限和系统设置':'如需开通其他功能，请联系管理员'}</small></header>
          <ul>{items.map(item=>{const Icon=ICONS[item.id]??LayoutGrid;return <li key={item.id} data-off={!item.on||undefined}><Icon size={18} aria-hidden="true"/><span>{item.name}</span><em>{!item.on?'未开通':item.role??<Check size={18} role="img" aria-label="已开通"/>}</em></li>;})}</ul></section>
        {phone&&<section className="sx-card ac-acts">{acts}</section>}
      </div>
    </div>
    {open==='avatar'&&<Avatars user={profile} onClose={()=>setOpen(null)} onPick={async id=>{const user=await updateMyAvatar(id);setProfile(now=>now&&{...now,...user});onUserChanged(user);say('头像已更换');}}/>}
    {open==='password'&&<Password profile={profile} before={beforePasswordChange} onChanged={onPasswordChanged} onClose={()=>setOpen(null)}/>}
    {open==='leave'&&<Sure title="退出登录？" note="尚未发送的内容不会保留。" yes="退出登录" onClose={()=>setOpen(null)} onYes={()=>{setOpen(null);void onLogout();}}/>}
  </div>;
}

const EMPTY={now:'',next:'',again:''};
/** 改密码要填现在的；从企业微信进来的可以直接重设。 */
function Password({profile,before,onChanged,onClose}:{profile:PersonalProfile;before:()=>Promise<boolean>;onChanged:(message:string)=>void;onClose:()=>void}) {
  const reset=!!profile.password_reset,[words,setWords]=useState(EMPTY),[error,setError]=useState<{text:string;now?:boolean}|null>(null),[busy,setBusy]=useState(false),[asking,setAsking]=useState(false);
  const running=useRef(false),dirty=Object.values(words).some(Boolean);useUnloadGuard(dirty,running);
  const type=(next:Partial<typeof EMPTY>)=>{setWords({...words,...next});setError(null);};
  const save=async(event:FormEvent)=>{
    event.preventDefault();
    if(running.current||!newPasswordReady(words.next,words.again))return;
    if(!reset){
      if(words.now===words.next){setError({text:'新密码不能与当前密码相同'});return;}
      if(!await before())return;
    }
    running.current=true;setBusy(true);setError(null);
    try{
      if(reset){await resetMyPassword({new_password:words.next,confirm_password:words.again});say('密码已重设，网页登录请使用新密码');onClose();}
      else{const result=await changeMyPassword({current_password:words.now,new_password:words.next,confirm_password:words.again});setWords(EMPTY);onChanged(result.message);}
    }catch(reason){setError({text:reasonOf(reason,'密码未保存，请重试'),now:[400,429].includes((reason as {status?:number}).status??0)});}finally{running.current=false;setBusy(false);}
  };
  const long=words.next.length>=PASSWORD_MIN_LENGTH,strength=passwordStrength(words.next),bars=long?{较弱:1,一般:2,较高:3}[strength]:0;
  const hint=!words.next?`至少 ${PASSWORD_MIN_LENGTH} 位`:!long?`至少 ${PASSWORD_MIN_LENGTH} 位，还差 ${PASSWORD_MIN_LENGTH-words.next.length} 位`:`长度符合，安全性${strength}${words.again?words.again===words.next?'，两次一致':'，两次不一致':''}`;
  const field=(key:keyof typeof EMPTY,label:string,auto:string,placeholder?:string)=><PasswordField label={label} placeholder={placeholder} autoComplete={auto} required maxLength={1000} disabled={busy} value={words[key]} aria-invalid={key==='now'&&error?.now||undefined} onChange={value=>type({[key]:value})}/>;
  return <><Dialog title={reset?'重设密码':'修改密码'} busy={busy} onClose={()=>{if(dirty)setAsking(true);else onClose();}} note={reset?`用于在网页登录，账号为 ${profile.username}。保存后其他设备会退出，当前登录保留。`:'修改后所有设备都会退出，需用新密码重新登录。'}>
    <form className="ac-form" onSubmit={event=>void save(event)} aria-busy={busy}>
      <input type="text" autoComplete="username" value={profile.username} readOnly hidden/>
      {!reset&&<div>{field('now','当前密码','current-password')}{error?.now&&<p role="alert">{error.text}</p>}</div>}
      {field('next','新密码','new-password')}<div>{field('again','再次输入','new-password','再次输入新密码')}{error&&!error.now&&<p role="alert">{error.text}</p>}</div>
      <div className="ac-bars" role="status">{[1,2,3].map(at=><i key={at} data-on={at<=bars||undefined}/>)}<small>{hint}</small></div>
      <footer><button type="button" className="sx-btn" disabled={busy} onClick={()=>{if(dirty)setAsking(true);else onClose();}}>取消</button><button type="submit" className="sx-btn is-main" disabled={busy||!newPasswordReady(words.next,words.again)||!reset&&!words.now}>{busy?'正在保存':reset?'保存新密码':'修改密码'}</button></footer>
    </form></Dialog>
    {asking&&<Sure title="放弃修改密码？" note="已填写的密码不会保留。" no="继续填写" yes="放弃" onClose={()=>setAsking(false)} onYes={onClose}/>}</>;
}

const count=(value:number)=>value.toLocaleString('zh-CN');
const tokensOf=(value:number):[string,string]=>value>=1e8?[(value/1e8).toFixed(1),'亿']:value>=1e4?[(value/1e4).toFixed(1),'万']:[count(value),''];
function Usage({user,tasks}:{user:string;tasks:boolean}) {
  const [period,setPeriod]=useState<Period>('30'),[usage,setUsage]=useState<AIUsage|null>(null),[state,setState]=useState<'loading'|'ready'|'error'>('loading'),[again,setAgain]=useState(0);
  useEffect(()=>{
    const controller=new AbortController(),live=()=>!controller.signal.aborted;setState('loading');
    void fetchAIUsage(period,user,controller.signal).then(data=>{if(live()){setUsage(data);setState('ready');}}).catch(()=>{if(live())setState('error');});
    return()=>controller.abort();
  },[user,period,again]);
  const year=usage?.activity.reduce((sum,day)=>sum+day.runs,0)??0,cost=usage?.accounting_since!=null&&usage.cost_cny!=null;
  const numbers:[string,string,string][]=!usage?[]:tasks?[['聊天',count(usage.chats),'次'],['AI工作',count(usage.work),'次'],['已验收',count(usage.accepted_tasks),'项'],['Token',...tokensOf(usage.tokens)]]:[['聊天',count(usage.chats),'次'],['Token',...tokensOf(usage.tokens)],['使用天数',count(usage.active_days),'天']];
  const fact=(name:ReactNode,value:string,after='')=><span>{name} <b>{value}</b>{after}</span>;
  return <section className="sx-card ac-usage" aria-busy={state==='loading'}>
    <header><h3>使用情况<Hint text="已删除的聊天不计入次数，Token 和费用照常保留。"/></h3><Seg label="统计时间" value={period} items={PERIODS} onChange={setPeriod}/></header>
    {state==='error'&&usage&&<Warn onAction={()=>setAgain(value=>value+1)}>使用情况无法更新，当前显示的是上次读取的内容。</Warn>}
    {!usage?state==='error'?<Fail title="使用情况无法读取" onAction={()=>setAgain(value=>value+1)}/>:<Wait/>:<>
      <dl className="ac-numbers" data-count={numbers.length} data-loading={state==='loading'||undefined}>{numbers.map(([name,value,unit])=><div key={name}><dt>{name}</dt><dd>{value}{unit&&<small>{unit}</small>}</dd></div>)}</dl>
      <div className="ac-year"><span>{year?`近一年 ${count(year)} 次`:'近一年暂无使用记录'}</span><em aria-hidden="true">少{[0,1,2,3,4].map(level=><i key={level} data-level={level}/>)}多</em></div>
      <Heat usage={usage} year={year}/>
      {tasks&&<div className="ac-facts2" data-loading={state==='loading'||undefined}><p>{fact('运行',count(usage.executions),' 次')}{fact('成功',count(usage.successful))}{fact('失败',count(usage.failed))}{fact('停止',count(usage.stopped))}{fact('使用',count(usage.active_days),' 天')}</p>
        {cost&&<p>{fact('预估费用',`${Number(usage.cost_cny).toFixed(2)} 元`)}{Number(usage.pending_cny)>0&&fact('另有',`${Number(usage.pending_cny).toFixed(2)} 元`,' 待核对')}<span>{new Date(usage.accounting_since!).toLocaleDateString('sv').slice(5)} 起有费用记录</span></p>}</div>}
    </>}
  </section>;
}

/** 近一年每天用了多少，一格一天，一列一周，最近的在最右边。 */
function Heat({usage,year}:{usage:AIUsage;year:number}) {
  const box=useRef<HTMLDivElement>(null),held=useRef<{x:number;left:number}|null>(null);
  useLayoutEffect(()=>{const element=box.current;if(!element)return;const last=()=>{element.scrollLeft=element.scrollWidth;};last();const watch=new ResizeObserver(last);watch.observe(element);return()=>watch.disconnect();},[]);
  const {cells,months}=useMemo(()=>{
    const today=new Date(`${usage.today}T00:00:00Z`),first=new Date(today);first.setUTCDate(first.getUTCDate()-364);
    const blank=(first.getUTCDay()+6)%7,days=new Map(usage.activity.map(day=>[day.date,day])),peak=Math.max(1,...usage.activity.map(day=>day.runs)),marks:[number,string][]=[];
    const list=Array.from({length:blank+365},(_,index)=>{
      if(index<blank)return <i key={index} data-blank/>;
      const date=new Date(first);date.setUTCDate(first.getUTCDate()+index-blank);
      if(date.getUTCDate()===1&&Math.floor(index/7)<51)marks.push([Math.floor(index/7)+1,`${date.getUTCMonth()+1}月`]);
      const key=date.toISOString().slice(0,10),day=days.get(key),[tokens,unit]=tokensOf(day?.tokens??0);
      return <i key={index} data-level={day?.runs?Math.ceil(day.runs/peak*4):0} title={day?.runs?`${key.slice(5)}　${day.runs} 次　${tokens}${unit&&` ${unit}`} Token`:`${key.slice(5)}　未使用`}/>;
    });
    return {cells:list,months:marks};
  },[usage]);
  return <div className="ac-heat"><div ref={box} tabIndex={0} role="img" aria-label={`近一年每天的使用次数，共 ${count(year)} 次`}
    onPointerDown={event=>{if(event.pointerType==='mouse')held.current={x:event.clientX,left:box.current!.scrollLeft};}} onPointerMove={event=>{if(held.current&&event.buttons)box.current!.scrollLeft=held.current.left-(event.clientX-held.current.x);else held.current=null;}}>
    <div>{cells}</div><p aria-hidden="true">{months.map(([column,name])=><span key={column} style={{gridColumnStart:column}}>{name}</span>)}</p></div></div>;
}

const FACES=Array.from({length:AVATAR_COUNT},(_,index)=>index+1);
function Avatars({user,onPick,onClose}:{user:PersonalProfile;onPick:(id:number)=>Promise<void>;onClose:()=>void}) {
  const current=user.avatar_id??0,[picked,setPicked]=useState(current),[busy,setBusy]=useState(false),[error,setError]=useState(''),grid=useRef<HTMLDivElement>(null);
  useEffect(()=>{const now=grid.current?.querySelector<HTMLElement>('[aria-checked=true]');if(now)grid.current!.scrollTop=now.offsetTop-grid.current!.clientHeight/2+now.offsetHeight/2;},[]);
  const move=(event:KeyboardEvent<HTMLDivElement>)=>{
    const buttons=[...grid.current!.querySelectorAll('button')],at=buttons.indexOf(document.activeElement as HTMLButtonElement);if(at<0)return;
    const across=buttons.filter(item=>item.offsetTop===buttons[0].offsetTop).length,step=({ArrowRight:1,ArrowLeft:-1,ArrowDown:across,ArrowUp:-across,Home:-at,End:buttons.length-1-at} as Record<string,number>)[event.key];
    if(step===undefined)return;
    event.preventDefault();const next=Math.min(buttons.length-1,Math.max(0,at+step));buttons[next].focus();setPicked(next+1);
  };
  const save=async()=>{setBusy(true);setError('');try{await onPick(picked);onClose();}catch(reason){setError(reasonOf(reason,'头像未更换，请重试'));setBusy(false);}};
  return <Dialog title="更换头像" width={480} busy={busy} onClose={onClose} acts={<><button type="button" className="sx-btn" disabled={busy} onClick={onClose}>取消</button><button type="button" className="sx-btn is-main" disabled={busy||!picked||picked===current} onClick={()=>void save()}>{busy?'正在更换':'使用此头像'}</button></>}>
    <div className="ac-compare"><span><UserAvatar user={user} className="sx-face"/><small>当前</small></span><ArrowRight size={18} aria-hidden="true"/><span><UserAvatar user={{...user,avatar_id:picked||null}} className="sx-face"/><small>更换后</small></span></div>
    <div ref={grid} className="ac-grid" role="radiogroup" aria-label="头像" onKeyDown={move}>{FACES.map(id=><button key={id} type="button" role="radio" aria-checked={id===picked} aria-label={`头像 ${id}`} tabIndex={id===(picked||1)?0:-1} disabled={busy} onClick={()=>setPicked(id)}><img src={avatarUrl(id)} alt="" loading="lazy" decoding="async"/></button>)}</div>
    {error&&<p className="ac-error" role="alert">{error}</p>}
  </Dialog>;
}
