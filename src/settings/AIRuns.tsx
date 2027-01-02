import type {AIQueueState,AIRunSummary} from '../api';
import {duration,elapsedSeconds} from '../components/aiConfigValues';
import {UserAvatar} from '../components/UserAvatar';
import {ClockBack,User} from '../icons';
import type {ManagedUser} from '../types';
import {Big,Foot} from './AIUsage';
import {None} from './frame';

const time=(at:string|null)=>at?new Date(at).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false}):'';
const dayOf=(at:string|number)=>new Date(at).toLocaleDateString('sv',{timeZone:'Asia/Shanghai'});
const whenOf=(at:string|null)=>at?`${dayOf(at)===dayOf(Date.now())?'':`${dayOf(at).slice(5)} `}${time(at)}`:'';
function stateOf(run:AIRunSummary):[string,'wait'|'bad'|''] {
  if(run.ended_at)return run.status==='failed'||run.status==='blocked'?['失败','bad']:run.status==='stopped'?['已停止','']:['已完成',''];
  if(run.stop_requested)return ['正在停止',''];
  if(run.native_status==='waitingOnApproval')return ['等待批准','wait'];
  if(run.native_status==='waitingOnUserInput'||run.status==='waiting')return ['等待输入','wait'];
  if(run.native_status==='systemError')return ['异常','bad'];
  return run.status==='queued'?['排队中','']:run.phase==='starting'?['正在启动','']:['运行中',''];
}
type Runs={runs:AIRunSummary[];users:ManagedUser[];readAt:number|null};
const faceOf=(run:AIRunSummary,users:ManagedUser[])=><UserAvatar className="sx-face" user={users.find(user=>user.id===run.owner_id)??{id:run.owner_id,display_name:run.owner_name}}/>;
const kindOf=(run:AIRunSummary)=>run.work?'AI工作':'聊天';
/** 正在用的人：长条是已经用了多久，满格 30 分钟。 */
const Live=({runs,users,readAt}:Runs)=><div className="ai-live">{runs.map(run=>{
  const [text,tone]=stateOf(run),seconds=elapsedSeconds(run.started_at??run.queued_at,readAt);
  return <div key={run.id} title={run.title??undefined}>{faceOf(run,users)}<p>{run.owner_name}<small>{kindOf(run)}</small></p><i><b data-tone={tone||undefined} style={{width:`${Math.min(100,(seconds??0)/18)}%`}}/></i><em data-tone={tone||undefined}>{text}</em><span>{seconds===null?'':duration(seconds)}</span></div>;
})}</div>;
/** 结束了的：没出问题的写用了多久。 */
const Ended=({runs,users,full}:Omit<Runs,'readAt'>&{full?:boolean})=><div className="ai-ended" data-full={full||undefined}>{runs.map(run=>{
  const [text,tone]=stateOf(run),seconds=elapsedSeconds(run.started_at??run.queued_at,Date.parse(run.ended_at??'')),took=seconds===null?'':duration(seconds);
  return <div key={run.id} title={full?undefined:run.title??undefined}>{faceOf(run,users)}<p>{run.owner_name}<small>{full?`${kindOf(run)}，${whenOf(run.ended_at)}`:whenOf(run.ended_at)}</small></p>{full&&<><u>{run.title}</u><em data-tone={tone||undefined}>{text}</em></>}<span data-tone={!full&&tone||undefined} data-dim={!full&&run.status==='stopped'||undefined}>{full||text==='已完成'?took:text}</span></div>;
})}</div>;

/** 运行情况：现在谁在用、过去一天有多忙、哪些没做成。 */
export function Runs({queue,users,readAt,onLive,onEnded}:{queue:AIQueueState;users:ManagedUser[];readAt:number|null;onLive:()=>void;onEnded:()=>void}) {
  const sum=(key:'total'|'failed')=>queue.hours.reduce((all,hour)=>all+hour[key],0),failed=sum('failed'),peak=Math.max(1,...queue.hours.map(hour=>hour.total)),all=queue.running+queue.waiting+queue.queued,shown=queue.items.slice(0,5),at=readAt??Date.now(),today=dayOf(at);
  const more=all-shown.length,queued=Math.max(0,queue.queued-shown.filter(run=>run.status==='queued').length);
  return <>
    <div className="sx-card ai-top"><Big label="正在运行" value={queue.running} unit="个" facts={[['等待回应',queue.waiting],['排队',queue.queued],['24 小时',`${sum('total').toLocaleString()} 次`],['失败',`${failed} 次`,failed>0]]}/>
      <div className="ai-hours"><small>过去 24 小时，每小时次数</small><div role="group" aria-label="过去 24 小时每小时次数">{queue.hours.map((hour,index)=>{const text=`${time(hour.at)} 起 1 小时，${hour.total} 次${hour.failed?`，失败 ${hour.failed} 次`:''}`;return <i key={hour.at} role="img" aria-label={text} title={text} data-now={index===queue.hours.length-1||undefined}><b style={{height:hour.total?6+hour.total/peak*98:3}}>{hour.failed>0&&<s style={{height:Math.max(7,hour.failed/peak*98)}}/>}{index===queue.hours.length-1&&hour.total>0&&<u>{hour.total}</u>}</b></i>;})}</div>
        <p className="ai-axis">{[0,4,10,14,18].filter(index=>queue.hours[index]).map(index=><span key={index} data-near={index===4||index===14||undefined} style={index?{left:`${(index+.5)/24*100}%`}:undefined}>{index===0&&dayOf(queue.hours[0].at)!==today?'昨天 ':''}{time(queue.hours[index].at)}</span>)}<span data-end>现在</span></p></div></div>
    <div className="ai-duo"><section className="sx-card ai-panel"><header><h3>使用人员</h3>{shown.length>0&&<div className="ai-scale"><small>0</small><small>30 分钟</small></div>}</header>{shown.length?<><Live runs={shown} users={users} readAt={readAt}/>{more>0?<Foot onClick={onLive} note={queued>0?`另有 ${more} 个，其中 ${queued} 个排队`:`另有 ${more} 个`}>查看全部 {all} 个</Foot>:<Foot onClick={onLive}>查看全部</Foot>}</>:<None icon={User} title="当前无人使用"/>}</section>
      <section className="sx-card ai-panel"><header><h3>最近结束</h3></header>{queue.recent.length?<><Ended runs={queue.recent.slice(0,5)} users={users}/><Foot onClick={onEnded}>查看全部</Foot></>:<None icon={ClockBack} title="暂无记录"/>}</section></div>
  </>;
}
export const RunsAll=({live,total,...props}:Runs&{live:boolean;total:number})=><div className="sx-page"><div className="sx-card ai-list">{props.runs.length?live?<Live {...props}/>:<Ended full {...props}/>:<None icon={live?User:ClockBack} title={live?'当前无人使用':'暂无记录'}/>}</div>{live&&total>props.runs.length&&<small className="ai-note">显示最早提交的 {props.runs.length} 个，共 {total} 个。</small>}</div>;
