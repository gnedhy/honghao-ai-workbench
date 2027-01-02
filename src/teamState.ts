// 侧栏、搜索要用的团队项目和团队任务：打开页面后稍等再读，离开团队工作时更新一次。
import {useEffect,useState} from 'react';
import {fetchWorkManagementState,type WorkManagementState} from './api';
import {projectLook} from './components/ProjectMark';
import type {Project} from './types';
import {WORK_SAVED} from './workbenches/workSaved';

export type TeamState=Pick<WorkManagementState,'tasks'|'projects'|'people'>;
export function useTeamState(enabled:boolean,inside:boolean):TeamState|null {
  const [team,setTeam]=useState<TeamState|null>(null),[turn,setTurn]=useState(0);
  // 别处刚安排了事或建了项目，马上重读一次
  useEffect(()=>{const again=()=>setTurn(number=>number+1);window.addEventListener(WORK_SAVED,again);return()=>window.removeEventListener(WORK_SAVED,again);},[]);
  useEffect(()=>{
    if(!enabled||inside&&!turn)return;
    const controller=new AbortController(),timer=setTimeout(()=>void fetchWorkManagementState(controller.signal).then(({tasks,projects,people})=>setTeam({tasks,projects,people}),()=>{/* 读不到就先不列 */}),turn?0:900);
    return()=>{clearTimeout(timer);controller.abort();};
  },[enabled,inside,turn]);
  return enabled?team:null;
}
// 新建格式器很慢，几百件任务逐个算时共用一个
const beijingDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
/** 离今天几天；没定日期返回 null */
export function daysLeft(due:string|null){
  if(!due)return null;
  const today=beijingDate.format(new Date());
  return Math.round((Date.parse(due)-Date.parse(today))/864e5);
}
export const dueText=(due:string|null)=>{const left=daysLeft(due);return left===null?'':left<0?`超 ${-left} 天`:left===0?'今天':left===1?'明天':due!.slice(5);};

/** 菜单里还没聊过的团队项目用它开头，选中以后才在后台建好归处 */
export const TEAM='team:';
/** 团队项目下的聊天归处换上团队项目现在的名字和图标，排在自己的项目前面 */
export const withTeam=(rows:Project[],team:TeamState|null):Project[]=>rows.map(row=>{
  const at=row.team_id&&team?.projects.find(item=>item.id===row.team_id);
  return at?{...row,title:at.name,...projectLook(at.id,at)}:row;
}).sort((a,b)=>Number(!a.team_id)-Number(!b.team_id));
/** 「归到项目」能选的：没结束的团队项目，再是自己的项目 */
export const projectPicksOf=(rows:Project[],team:TeamState|null,me:string):Project[]=>[
  ...(team?.projects??[]).filter(item=>!item.ended).map(item=>rows.find(row=>row.team_id===item.id)??{id:TEAM+item.id,title:item.name,...projectLook(item.id,item),owner_id:me,revision:0,team_id:item.id}),
  ...rows.filter(row=>!row.team_id&&!row.removed&&row.owner_id===me)];
