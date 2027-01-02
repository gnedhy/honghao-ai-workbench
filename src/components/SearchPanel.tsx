import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Brain,FileText,Search,Talk,UsersRound,X,Zap} from '../icons';
import {fetchJson,workspaceHeaders} from '../api';
import {listKnowledge,type Knowledge} from '../brain/brainData';
import type {Skill} from '../chat/Skills';
import {searchRecords,type SearchRecord} from '../chat/searchRecords';
import {dueText,daysLeft,type TeamState} from '../teamState';
import {taskTitle} from '../taskPresentation';
import type {Conversation,Project,TaskItem,WorkbenchId} from '../types';
import type {FileVersion} from '../chat/fileVersions';
import {useBackStep} from './backStep';
import {useGhost} from './ghost';
import {APP_ICONS} from './appIcons';
import {NavIcon} from './NavIcon';
import {ProjectMark} from './ProjectMark';
import {useSheetMode} from './sheet';
import './searchPanel.css';

export type SearchPick={kind:'chat'|'project'|'todo'|'task'|'knowledge'|'app';id:string}|{kind:'file';id:string;file:FileVersion}|{kind:'person';id:string}|{kind:'skill';id:string;skill:Skill};
type Row={key:string;label:string;meta?:string;fresh?:boolean;words?:string;icon:ReactNode;pick:SearchPick};
const mark=(text:string,find:string)=>{const at=find?text.toLowerCase().indexOf(find):-1;return at<0?text:<>{text.slice(0,at)}<mark>{text.slice(at,at+find.length)}</mark>{text.slice(at+find.length)}</>;};
const day=(at?:string|null)=>{if(!at)return '';const left=daysLeft(at.slice(0,10));return left===0?'今天':left===-1?'昨天':at.slice(5,10);};

/** 搜索：悬停出现（peek）就能直接打字，移开就收；点了或打了字才留住。没输入时列最近的聊天和今天要做的。 */
export default function SearchPanel({peek,owner,chats,unread,projects,team,tasks,knowledge,apps,files,skills,people,onPin,onClose,onPick}:{peek:boolean;owner:string;chats:Conversation[];unread:string;projects:Project[];team:TeamState|null;tasks:TaskItem[];
  knowledge:boolean;apps:{id:WorkbenchId;title:string}[];files:boolean;skills:boolean;people:{id:string;name:string}[];onPin:()=>void;onClose:()=>void;onPick:(pick:SearchPick)=>void}) {
  const [text,setText]=useState(''),[at,setAt]=useState(0),[remote,setRemote]=useState<{key:string;rows:SearchRecord[];error:string}|null>(null);
  const [near,setNear]=useState<{files:FileVersion[];skills:Skill[];knowledge:Knowledge[]}>({files:[],skills:[],knowledge:[]});
  const input=useRef<HTMLInputElement>(null),list=useRef<HTMLDivElement>(null),panel=useRef<HTMLDivElement>(null),phone=useSheetMode();
  const dim=useRef<HTMLDivElement>(null);
  useGhost(panel,phone?'scale(.98)':'translateX(-6px)');useGhost(dim,'none',140);
  const said=text.trim(),find=said.toLowerCase(),fresh=new Set(unread.split(' '));
  useEffect(()=>{
    if(!said||!files)return;const controller=new AbortController();
    const timer=setTimeout(()=>void searchRecords(said,true,owner,controller.signal).then(value=>{if(!controller.signal.aborted)setRemote({key:said,...value});}),200);
    return()=>{clearTimeout(timer);controller.abort();};
  },[said,files,owner]);
  // 打开时读最近的两个文件和能用的技能；读不到就不列
  useEffect(()=>{
    const controller=new AbortController(),init={signal:controller.signal,headers:workspaceHeaders(owner)};
    if(files)void fetchJson<FileVersion[]>('/api/ai-files?limit=2',init).then(rows=>setNear(value=>({...value,files:rows.slice(0,2)})),()=>{});
    if(skills)void fetchJson<Skill[]>('/api/skills',init).then(rows=>setNear(value=>({...value,skills:rows.filter(row=>row.enabled)})),()=>{});
    if(knowledge)void listKnowledge(owner,controller.signal).then(rows=>setNear(value=>({...value,knowledge:rows})),()=>{});
    return()=>controller.abort();
  },[files,skills,knowledge,owner]);
  const before=useRef<Element|null>(null);
  useEffect(()=>{const own=panel.current,now=document.activeElement;if(!own?.contains(now))before.current=now;const node=before.current;return()=>{if(node instanceof HTMLElement&&node.isConnected&&(!own?.isConnected||own.inert))node.focus({preventScroll:true});};},[]);
  // 悬停出现也直接给光标，不用再点一下；移开收起时，上面那一步把光标还回去
  useEffect(()=>{input.current?.focus({preventScroll:true});},[peek]);
  useBackStep(!peek,onClose);
  // 贴着侧栏右边，和搜索按钮同一高度
  useLayoutEffect(()=>{
    const node=panel.current;if(!node||phone)return;
    const side=document.querySelector('.sidebar')?.getBoundingClientRect(),button=[...document.querySelectorAll('[data-search]')].find(item=>item.getClientRects().length&&getComputedStyle(item).visibility!=='hidden')?.getBoundingClientRect();
    node.style.setProperty('--side',`${side?.right??0}px`);node.style.setProperty('--top',`${button?.top??14}px`);
  },[phone]);
  const has=(row:Row)=>`${row.label} ${row.words??''}`.toLowerCase().includes(find);
  const own=chats.filter(row=>!row.archived).reverse().map((row):Row=>({key:'c'+row.id,label:row.title,meta:row.is_running?'正在做':day(row.last_message_at),fresh:fresh.has(row.id),icon:<Talk/>,pick:{kind:'chat',id:row.id}}));
  const todo=[...(team?.tasks??[])].filter(row=>row.stage!=='已完成'||find).sort((a,b)=>Number(a.stage==='已完成')-Number(b.stage==='已完成')||(daysLeft(a.due)??99)-(daysLeft(b.due)??99));
  const todoRow=(row:TeamState['tasks'][number]):Row=>({key:'t'+row.id,label:row.title,meta:[row.owner_name,row.stage,row.stage==='已完成'?'':dueText(row.due)].filter(Boolean).join('，'),words:row.owner_name,icon:<NavIcon name="todo"/>,pick:{kind:'todo',id:row.id}});
  const given=[...tasks].reverse().map((row):Row=>({key:'a'+row.id,label:taskTitle(row),meta:'AI',words:row.objective,icon:<NavIcon name="todo"/>,pick:{kind:'task',id:row.id}}));
  const waiting=remote?.key!==said;
  const fileRow=(file:FileVersion):Row=>({key:'f'+file.id,label:file.path.split('/').at(-1)!,meta:file.path.includes('/')?file.path.split('/').at(-2):'',icon:<FileText/>,pick:{kind:'file',id:file.id,file}});
  const groups:[string,Row[]][]=find?[
    ['人',people.filter(row=>row.name.toLowerCase().includes(find)).slice(0,8).map((row):Row=>({key:'h'+row.id,label:`看${row.name}的工作`,icon:<UsersRound/>,pick:{kind:'person',id:row.name}}))],
    ['会话',own.filter(has).slice(0,8)],
    ['待办',[...todo.map(todoRow),...given].filter(has).slice(0,8)],
    ['项目',projects.filter(row=>!row.removed).map((row):Row=>({key:'p'+row.id,label:row.title,icon:<ProjectMark icon={row.icon} color={row.color}/>,pick:{kind:'project',id:row.id}})).filter(has).slice(0,8)],
    ['资料库',[...(waiting?[]:remote?.rows??[]).flatMap((row):Row[]=>row.file?[fileRow(row.file)]:[]),...near.knowledge.map((row):Row=>({key:'k'+row.id,label:row.title,meta:row.place,words:row.body+' '+row.topic,icon:<Brain/>,pick:{kind:'knowledge',id:row.id}})).filter(has)].slice(0,8)],
    ['技能',near.skills.map((row):Row=>({key:'s'+row.id,label:row.title,words:row.description,icon:<Zap/>,pick:{kind:'skill',id:row.id,skill:row}})).filter(has).slice(0,8)],
    ['应用',apps.map((row):Row=>({key:'w'+row.id,label:row.title,icon:APP_ICONS[row.id].line,pick:{kind:'app',id:row.id}})).filter(has)],
  ]:[['最近',own.slice(0,4)],['待办',todo.filter(row=>{const left=daysLeft(row.due);return left!==null&&left<=0;}).slice(0,3).map(todoRow)],['资料库',near.files.map(fileRow)]];
  const shown=groups.filter(([,rows])=>rows.length),flat=shown.flatMap(([,rows])=>rows),current=Math.min(at,flat.length-1);
  const move=(step:number)=>{if(!flat.length)return;const next=(current+step+flat.length)%flat.length;setAt(next);list.current?.querySelectorAll('[role=option]')[next]?.scrollIntoView({block:'nearest'});};
  const choose=(row?:Row)=>{if(row){onPick(row.pick);onClose();}};
  return <><div ref={dim} className="search-dim" data-peek={peek||undefined} onClick={onClose}/>
    <div ref={panel} className="search-panel" role="dialog" aria-modal={!peek} aria-label="搜索" onPointerDown={()=>{if(peek)onPin();}} onKeyDown={event=>{
      if(event.nativeEvent.isComposing)return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();}
      else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();move(event.key==='ArrowDown'?1:-1);}
      else if(event.key==='Enter'&&event.target===input.current){event.preventDefault();choose(flat[current]);}
      else if(event.key==='Tab'){event.preventDefault();input.current?.focus();}
    }}>
      <div className="search-panel__field"><Search size={20} aria-hidden="true"/>
        <input ref={input} type="text" enterKeyHint="search" autoComplete="off" spellCheck={false} maxLength={128} placeholder="搜聊天、待办、资料和技能" role="combobox" aria-label="搜聊天、待办、资料和技能" aria-expanded="true" aria-controls="search-list" aria-activedescendant={flat[current]&&'search-'+flat[current].key} value={text} onChange={event=>{setText(event.target.value);setAt(0);if(peek)onPin();}}/>
        {phone&&<button className="icon-button" type="button" aria-label="关闭搜索" onClick={onClose}><X size={18}/></button>}</div>
      <div ref={list} id="search-list" className="search-panel__list" role="listbox" aria-label="结果">
        {shown.map(([title,rows])=><div key={title} role="group" aria-label={title}><b aria-hidden="true">{title}</b>{rows.map(row=>{const index=flat.indexOf(row);return <div key={row.key} id={'search-'+row.key} role="option" aria-selected={index===current} onPointerMove={()=>{if(index!==at)setAt(index);}} onClick={()=>choose(row)}>
          {row.icon}<span>{mark(row.label,find)}</span>{row.fresh?<i role="img" aria-label="有新回复"/>:row.meta&&<small>{row.meta}</small>}</div>;})}</div>)}
        {!flat.length&&!(find&&files&&waiting)&&<p>{find?`没有找到「${said}」，换个词试试`:'还没有聊天和待办'}</p>}
        {find&&!waiting&&remote?.error&&<p role="alert">{remote.error}</p>}
      </div>
    </div></>;
}
