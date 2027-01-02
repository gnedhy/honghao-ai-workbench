import {useCallback,useEffect,useRef,useState} from 'react';
import {fetchJson,startExecution,workspaceJson,workspaceRead} from '../api';
import {toast} from '../components/Toaster';
import type {Conversation,ConversationMessage,ExecutionMode,TaskItem} from '../types';

/** 聊天里交给 AI 的一件事。它在后台有自己的会话，这里只是聊天里的那张卡。 */
export type ChatWork={conversation_id:string;created_at:string;message_id:string;task:TaskItem;answer:string|null;plan:string|null;
  run:{id:string;input_message_id:string;status:string;phase:string;waiting_reason:string|null;started_at:string|null;ended_at:string|null}|null};
export type WorkOrder={title:string;content:string;submission_key:string;project_id:string|null;with_context:boolean;answer_id?:string;execution_mode:ExecutionMode;file_ids:string[];skill_ids:string[]};
/** 一句话里拆出来的一件安排。人和项目由后台按本人的权限对上，对不上的空着让人选。 */
export type ArrangeItem={title:string;note:string;due:string|null;/** 原话里怎么叫这个人 */said:string;/** 'ai' 是交给 AI */owner_id:string|null;/** 这个称呼可能是这几位 */likely:string[];/** 说的人对不上：no 是有这个人但不能给他派活，none 是没找到 */missed?:''|'no'|'none';project_id:string|null;priority:string;repeat?:''|'weekly'};
/** 问企业微信的一句话：看日程、找纪要、约会议。日期写成 YYYY-MM-DD，约会议没说哪天时空着。 */
export type WecomAsk={what:'agenda'|'notes'|'meet';begin:string;end:string;/** 只问上午、下午或晚上 */part?:string;title:string;people:string[];time:string;minutes:number;place:string};
export type Sorted={kind:'ask'|'work'|'arrange'|'wecom';wecom?:WecomAsk;title:string;/** 原话里说的项目名 */project?:string;questions:{question:string;options:string[];suggest:number}[];items:ArrangeItem[]};
export type SortPage=''|'team'|'task'|'award';
type Selection={model:string;effort:string}|undefined;

const path=(id:string)=>`/api/conversations/${encodeURIComponent(id)}/work`;
export const sortSentence=(text:string,owner:string,page:SortPage='',/** 在主页上，可以出企业微信的卡片 */wecom=false)=>fetchJson<Sorted>('/api/conversation-work/sort',{...workspaceJson('POST',{text,page,...(wecom?{wecom}:{})},owner),signal:AbortSignal.timeout(18000)});
export type CardChange={what:string;was:string;now:string};
const clip=(text:string)=>text.trim().slice(0,200);
/** 卡片猜得准不准：改了什么、取消还是转去提问，记下来让它以后猜得更准。没记上不打扰人。 */
export const keepSignal=(owner:string,card:'work'|'arrange'|'wecom',outcome:'start'|'cancel'|'ask',title:string,changes:CardChange[]=[])=>{
  void fetchJson('/api/conversation-work/signals',workspaceJson('POST',{card,outcome,title:clip(title),changes:changes.slice(0,20).map(row=>({what:row.what.trim().slice(0,60),was:clip(row.was),now:clip(row.now)}))},owner)).catch(()=>{});
};
/** 有可能是要做的事才请 AI 判断，一般的提问直接发，不多等。 */
export const mayBeWork=(text:string)=>/写|做|整理|生成|汇总|归纳|列|画|准备|起草|设计|制作|翻译|改成|出(?:一|个|份|张)|文档|表格|PPT|海报|方案|清单|报告/i.test(text)
  &&!isQuestion(text);
// 等结果时说的两句：先看是什么事，再看缺什么
export const lookingSteps=(text:string):readonly [string,string]=>/[两几二三四五六七八九十\d]\s*件/.test(text)?['正在看有几件事','正在排人和日期']:mayWecom(text)?['正在看要查什么','正在看是哪天']:mayArrange(text)?['正在看是什么事','正在认人和日期']:['正在看是什么事','正在看还缺什么'];
// 说了哪天、又说了做什么，没提谁做也算，例如「明天下午三点前交报价单」
const DATED=/(?:今[天晚]|明[天早晚]|后天|(?:周|星期|礼拜)[一二三四五六日天末]|下周|月[底初中末]|\d\s*[号日]).{0,14}(?:前|交|发|去|给|寄|送|回|问|谈|打|签|写|做|准备|整理|拜访|跟进|确认|核对|检查|提交|完成|弄|搞定)/;
/** 像是在安排人：让、叫、提醒谁做什么，或者记下自己哪天要做的事。 */
export const mayArrange=(text:string)=>(/让|叫|安排|通知|提醒|交给|派|[建加记]一?[个条].{0,4}待办|请.{1,5}(?:把|在|去)/.test(text)||DATED.test(text))&&!isQuestion(text);
/** 新说的一句话：不是单纯提问、打招呼，也不是一大段材料，就请 AI 判断，不靠词表猜。「能不能让谁做什么」是用问句请人做事，也让 AI 看。 */
export const maySort=(text:string)=>{const said=text.trim();return said.length>2&&said.length<=300&&(!isQuestion(said)||/[帮让叫请]|麻烦/.test(said))&&!/^(?:你好|您好|哈喽|嗨|早上好|下午好|晚上好|早安|晚安|谢谢|多谢|辛苦了|哈哈)[^，,。]{0,6}$/.test(said);};
/** 像是要看自己的会和日程、找纪要、约人开会。 */
export const mayWecom=(text:string)=>/^(?:请|麻烦)?(?:帮我|我想|我要|想)?约(?![定束等莫有\d])|日程|纪要|会议|例会|碰(?:一下|个|头|面)|忙不忙|空不空|[有开约场个些么]会(?=$|[，。,.?？！!\s要开吗呢议])/.test(text);
export const isQuestion=(text:string)=>/[?？]\s*$|(?:吗|呢|么)[。.]?\s*$|^(?:为什么|怎么|如何|什么|谁|哪|多少|能不能|可不可以|有没有|是不是|解释)/.test(text.trim());
/** 只管搜的框里，写的是问题或者一件要做的事，不是要找的字。 */
export const mayAsk=(text:string)=>{const said=text.trim();return isQuestion(said)||/^(?:请|麻烦)?帮我/.test(said)
  ||said.length>5&&(/^(?:请|麻烦)?(?:让|叫|安排|提醒|交给|派|通知(?:一下|大家|所有|全体|各))/.test(said)||/(?:写|做|整理|生成|汇总|起草|设计|准备|画|列|翻译|出)(?:一下|一?[份个张篇套版]|成)/.test(said));};
/** 预算用完、技能停用这类原因后台说得清楚，照实显示；其余用页面自己的话。 */
export const whyNot=(error:unknown,other:string)=>[402,422,429].includes((error as {status?:number}).status??0)?(error as Error).message:other;
/** 收下一件事并马上开始；已经收下但没能开始时，卡片上还能点开始。 */
export async function handOver(chat:string|null,order:WorkOrder,owner:string,selection:Selection){
  const saved=await fetchJson<{conversation:Conversation;work:ChatWork}>(chat?path(chat):'/api/conversation-work',workspaceJson('POST',order,owner));
  if(!saved.work.run)await startExecution(saved.work.conversation_id,saved.work.message_id,owner,selection).catch(error=>toast(whyNot(error,'收下了，但还没开始，在卡片上点「开始」'),{tone:'error'}));
  return saved;
}

const MOVING=['queued','running'];
/** 这段聊天里的几件事；有在做的就一直跟着变。 */
export function useChatWork(chat:string|null,owner:string,lost:(error:unknown)=>boolean){
  const [state,setState]=useState<{chat:string|null;rows:ChatWork[]}>({chat:null,rows:[]});
  const [revision,setRevision]=useState(0);
  const onLost=useRef(lost);onLost.current=lost;
  useEffect(()=>{
    if(!chat)return;
    const stop=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
    const read=async()=>{
      clearTimeout(timer);let wait=5000;
      try{
        const rows=await fetchJson<ChatWork[]>(path(chat),workspaceRead(stop.signal,owner));
        if(stop.signal.aborted)return;
        setState({chat,rows});
        wait=rows.some(row=>MOVING.includes(row.task.status))?1500:rows.some(row=>row.task.status==='waiting')?5000:0;
      }catch(error){if(stop.signal.aborted||onLost.current(error))return;}
      if(wait)timer=setTimeout(()=>void read(),wait);
    };
    const back=()=>{if(document.visibilityState==='visible')void read();};
    void read();document.addEventListener('visibilitychange',back);
    return()=>{stop.abort();clearTimeout(timer);document.removeEventListener('visibilitychange',back);};
  },[chat,owner,revision]);
  return {works:state.chat===chat?state.rows:[],refresh:useCallback(()=>setRevision(n=>n+1),[])};
}

export type WorkSpot={work:ChatWork;/** 成果已经放到下面，这里只留一行 */line:boolean};
/** 卡片放在交出去的那句后面；做好以后下面又聊了别的，成果就放到最新的位置。返回每条消息后面的卡片，-1 是第一条消息之前。 */
export function placeWork(messages:ConversationMessage[],works:ChatWork[]){
  const spots=new Map<number,WorkSpot[]>(),at=(time:string)=>{
    let index=-1;const moment=Date.parse(time);
    messages.forEach((row,i)=>{if(Date.parse(row.created_at)<=moment)index=i;});
    // 不插在提问和它的回答中间
    while(index>=0&&messages[index].role==='user'&&!messages[index].run_id&&messages[index+1]&&messages[index+1].role!=='user')index++;
    return index;
  };
  const put=(index:number,spot:WorkSpot)=>spots.set(index,[...spots.get(index)??[],spot]);
  for(const work of works){
    const from=at(work.created_at),done=['review','completed'].includes(work.task.status)&&work.run?.ended_at?at(work.run.ended_at):from;
    if(done>from)put(from,{work,line:true});
    put(Math.max(from,done),{work,line:false});
  }
  return spots;
}
