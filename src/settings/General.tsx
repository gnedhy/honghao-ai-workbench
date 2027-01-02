import {Suspense,useEffect,useRef,useState} from 'react';
import {clearPersonalMemories,fetchPersonalMemories,fetchPersonalization,removePersonalMemory,updatePersonalization} from '../api';
import MessageBody from '../chat/LazyMessageBody';
import {setColorMode,useColorMode,type ColorMode} from '../colorMode';
import {MoreMenu} from '../components/MoreMenu';
import {useSheetMode} from '../components/sheet';
import {ChevronRight,ClockBack} from '../icons';
import {setMotion,useMotion} from '../motion';
import {memoryText,previewLines} from '../personalization/previewText';
import type {CurrentUser,PersonalMemory,PersonalizationSettings} from '../types';
import {CompanionRows} from './CompanionRows';
import {Fail,None,Sure,Tools,Wait,Warn} from './frame';
import {InstructionForm,denied,failureText,type TextRecord} from './Instructions';
import {say,sayBad,undoable} from './stack';
import {Toggle,useStack} from './ui';

export type UiFontSize=1|2|3|4|5;
export const FONT_SIZES=[{id:'1',label:'小'},{id:'2',label:'较小'},{id:'3',label:'标准'},{id:'4',label:'较大'},{id:'5',label:'大'}] as const;
const LOOKS:{id:ColorMode;label:string}[]=[{id:'light',label:'浅色'},{id:'dark',label:'深色'},{id:'system',label:'跟随系统'}];
const SUMMARY='memory_summary.md';
const dayText=(value:string)=>{const date=new Date(value),pad=(part:number)=>String(part).padStart(2,'0');return `${date.getFullYear()===new Date().getFullYear()?'':`${date.getFullYear()}-`}${pad(date.getMonth()+1)}-${pad(date.getDate())}`;};
const Mini=({dark,half}:{dark?:boolean;half?:boolean})=><span className="sx-mini" data-dark={dark||undefined} data-half={half||undefined}><span><b/><i/><i/><i/></span><span><i/><span><i/><b/></span><i/><i/></span></span>;

/** 常规：外观、字号、动画、伙伴，和个人记忆、个人指令。notice 是记忆和指令现在用不了的原因。 */
export function General({me,onUserChanged,ownerId,fontSize,onFontSize,loading,notice}:{me:CurrentUser;onUserChanged:(user:CurrentUser)=>void;ownerId:string;fontSize:UiFontSize;onFontSize:(size:UiFontSize)=>void;loading:boolean;notice:string}) {
  const {top,push,setBusy}=useStack(),look=useColorMode(),moving=useMotion()!=='less';
  const [settings,setSettings]=useState<PersonalizationSettings|null>(null),[error,setError]=useState(''),[blocked,setBlocked]=useState(false),[reload,setReload]=useState(0);
  const [items,setItems]=useState<PersonalMemory[]|null>(null),[itemsError,setItemsError]=useState('');
  const usable=!loading&&!notice;
  useEffect(()=>{
    if(!usable)return;
    const controller=new AbortController(),live=()=>!controller.signal.aborted;
    void fetchPersonalization(controller.signal,ownerId).then(value=>{if(live()){setSettings(value);setError('');setBlocked(false);}}).catch(reason=>{if(live()){setError(failureText(reason));setBlocked(denied(reason));}});
    void fetchPersonalMemories(controller.signal,ownerId).then(value=>{if(live()){setItems(value.items.map(item=>item.id.endsWith('.md')?{...item,content:memoryText(item.content)}:item));setItemsError('');}}).catch(reason=>{if(live())setItemsError(failureText(reason));});
    return()=>controller.abort();
  },[usable,reload,ownerId]);
  const writing=useRef(false);
  const run=async(work:()=>Promise<void>)=>{
    if(writing.current)return;
    writing.current=true;setBusy(true);
    try{await work();}catch(reason){setBlocked(denied(reason));sayBad(failureText(reason));}finally{writing.current=false;setBusy(false);}
  };
  const again=()=>setReload(value=>value+1);
  if(top?.id==='memory'&&settings)return <Memory settings={settings} items={items} error={itemsError} blocked={blocked} ownerId={ownerId} onReload={again} onItems={setItems}
    onSwitch={values=>run(async()=>{setSettings(await updatePersonalization({revision:settings.revision,...values},ownerId));})}
    onClear={()=>run(async()=>{await clearPersonalMemories(ownerId);setItems([]);setSettings({...settings,memory_count:0,legacy_memory_count:0,card_signal_count:0});say('个人记忆已全部清除');})}/>;
  if(top?.id==='instructions'&&settings) {
    const record=(value:PersonalizationSettings):TextRecord=>({content:value.instructions,revision:value.revision,updated_at:value.updated_at});
    const take=(value:PersonalizationSettings)=>{setSettings(value);return record(value);};
    return <InstructionForm name="个人指令" note="聊天和 AI工作都会遵循；与项目说明不一致时，以项目说明为准。清空并保存，可恢复系统默认。" initial={record(settings)}
      saved={text=>text.trim()?'已保存，下次提问生效':'已恢复系统默认'} onSave={async(instructions,revision)=>take(await updatePersonalization({revision,instructions},ownerId))} onReload={async()=>take(await fetchPersonalization(undefined,ownerId))}/>;
  }
  const kept=items?.filter(item=>!item.id.endsWith('.md'))??[],summary=items?.find(item=>item.id===SUMMARY);
  const lines=kept.length?kept.slice(0,4).map(item=>item.content):summary?previewLines(summary.content,4):[];
  const waiting=loading||!notice&&!settings&&!error;
  return <div className="sx-page sx-general">
    <section className="sx-card sx-looks" aria-labelledby="sx-look">
      <h3 id="sx-look">外观<small>仅对本设备生效</small></h3>
      <div role="radiogroup" aria-labelledby="sx-look">{LOOKS.map(({id,label})=><button key={id} type="button" role="radio" aria-checked={look===id} onClick={()=>setColorMode(id)}><span className="sx-look" aria-hidden="true"><Mini dark={id==='dark'}/>{id==='system'&&<Mini dark half/>}</span>{label}</button>)}</div>
      <div className="sx-pair"><div><span>字号<small>{FONT_SIZES[fontSize-1]?.label}</small></span><div className="sx-size"><small aria-hidden="true">小</small><div style={{'--at':`${(fontSize-1)*25}%`} as React.CSSProperties}>{FONT_SIZES.map((item,at)=><i key={item.id} data-in={at<fontSize-1||undefined} style={{left:`${at*25}%`}}/>)}<b/><input type="range" aria-label="字号" aria-valuetext={FONT_SIZES[fontSize-1]?.label} min={1} max={5} step={1} value={fontSize} onChange={event=>onFontSize(Number(event.target.value) as UiFontSize)}/></div><big aria-hidden="true">大</big></div></div>
        <div><span>界面动画</span><Toggle label="界面动画" on={moving} onChange={()=>{setMotion(moving?'less':'standard');say(moving?'界面动画已关闭':'界面动画已开启');}}/></div></div>
    </section>
    <CompanionRows off={loading?'':notice} me={me} onUserChanged={onUserChanged}/>
    <div className="sx-two">
      <button type="button" className="sx-card sx-note" disabled={!settings||blocked} onClick={()=>push({id:'memory',title:'个人记忆'})}><h3>个人记忆<small>{itemsError&&settings?'无法读取':kept.length?`${kept.length} 条`:summary?`${dayText(summary.updated_at)} 更新`:''}</small>{settings&&<ChevronRight size={16} aria-hidden="true"/>}</h3>
        {notice?<p>{notice}</p>:error?<p>{error}</p>:waiting||!items&&!itemsError?<p>正在读取</p>:lines.length?<ul>{lines.map((line,at)=><li key={at}>{line}</li>)}</ul>:<p>AI 会记住你的习惯和要求，也能查找历史聊天。</p>}</button>
      <button type="button" className="sx-card sx-note" disabled={!settings||blocked} onClick={()=>push({id:'instructions',title:'个人指令'})}><h3>个人指令<small>{settings&&(settings.instructions_default?'系统默认':settings.updated_at?`${dayText(settings.updated_at)} 更新`:'')}</small>{settings&&<ChevronRight size={16} aria-hidden="true"/>}</h3>
        {notice?<p>{notice}</p>:error?<p>{error}</p>:waiting?<p>正在读取</p>:<p>{previewLines(settings?.instructions??'',12).join(' ')||'告诉 AI 怎么和你沟通、用什么格式、不要做什么。'}</p>}</button>
    </div>
    {error&&!blocked&&<Warn onAction={again}>个人记忆和个人指令无法读取。</Warn>}
  </div>;
}

const SWITCHES=[
  ['memory_enabled','从聊天中记住','自动整理，说「记住」也会保存；卡片上改过什么也会记下'],
  ['memory_use','回答时参考','关闭后记忆保留，暂不使用'],
  ['history_search','参考历史聊天','需要时查找，并注明出处'],
] as const;
type Switches=Partial<Pick<PersonalizationSettings,'memory_enabled'|'memory_use'|'history_search'>>;
/** 详细记忆按大标题分段，一段一行。 */
function parts(item:PersonalMemory) {
  const found=item.content.split(/^(?=# )/m).map(text=>text.trim()).filter(Boolean);
  return found.map((text,at)=>{const [,head]=text.match(/^# +(.+)/)??[];return {id:`${item.id}:${at}`,title:head?.replace(/^Task Group:\s*/i,'')??'详细记忆',text:head?text.slice(text.indexOf('\n')+1||text.length).trim():text,day:item.updated_at};});
}

function Memory({settings,items,error,blocked,ownerId,onReload,onItems,onSwitch,onClear}:{settings:PersonalizationSettings;items:PersonalMemory[]|null;error:string;blocked:boolean;ownerId:string;onReload:()=>void;onItems:(change:(items:PersonalMemory[]|null)=>PersonalMemory[]|null)=>void;onSwitch:(values:Switches)=>Promise<void>;onClear:()=>Promise<void>}) {
  const {busy}=useStack(),phone=useSheetMode(),[clearing,setClearing]=useState(false),[open,setOpen]=useState<string|null>(null);
  const kept=items?.filter(item=>!item.id.endsWith('.md'))??[],files=items?.filter(item=>item.id.endsWith('.md'))??[],summary=files.find(item=>item.id===SUMMARY),details=files.filter(item=>item!==summary).flatMap(parts);
  const forget=(item:PersonalMemory)=>{
    const at=items!.indexOf(item),back=()=>onItems(current=>current&&!current.some(row=>row.id===item.id)?[...current.slice(0,at),item,...current.slice(at)]:current);
    onItems(current=>current?.filter(row=>row.id!==item.id)??null);
    undoable('已不再记住',()=>void removePersonalMemory(item.id,ownerId).catch(reason=>{
      if((reason as {status?:number}).status===404)return;
      back();sayBad(failureText(reason));
    }),back);
  };
  const legacy=settings.legacy_memory_count,cards=settings.card_signal_count,nothing=!(items?.length??settings.memory_count)&&!legacy&&!cards;
  const text=(content:string)=><div className="sx-doc"><Suspense fallback={<p>正在显示</p>}><MessageBody pending still content={content}/></Suspense></div>;
  const out=()=>save(kept,files),shown=details.find(part=>part.id===open);
  return <div className="sx-page sx-page--fill">
    {items&&!nothing&&<Tools>{phone?<MoreMenu label="更多" align="r" options={[...(items.length?[{value:'out',label:'导出'}]:[]),{value:'clear',label:'全部清除'}]} onSelect={value=>value==='out'?out():setClearing(true)}/>
      :<><button type="button" className="sx-btn" disabled={!items.length} onClick={out}>导出</button><button type="button" className="sx-btn" disabled={busy||blocked} onClick={()=>setClearing(true)}>全部清除</button></>}</Tools>}
    <div className="sx-card sx-three">{SWITCHES.map(([key,title,note])=><div key={key}><span>{title}<Toggle label={title} on={settings[key]} disabled={blocked} busy={busy} onChange={()=>void onSwitch({[key]:!settings[key]})}/></span><small>{note}</small></div>)}</div>
    {error?<div className="sx-card sx-fill"><Fail title="个人记忆无法读取" note={error} onAction={onReload}/></div>:!items?<div className="sx-card sx-fill"><Wait/></div>
      :!items.length?<div className="sx-card sx-fill"><None icon={ClockBack} title="暂无个人记忆" note={legacy?`另有 ${legacy} 条旧版记忆，可在「全部清除」时一并删除`:cards?`另有 ${cards} 条卡片修改记录，可在「全部清除」时一并删除`:'对 AI 说「记住」即可保存，聊天一段时间后也会自动整理'}/></div>
      :<div className="sx-cols" data-one={!files.length||undefined}>
        <section className="sx-card"><h3>你要求记住的<small>{kept.length} 条</small></h3>{kept.length?<ul className="sx-rows">{kept.map(item=><li key={item.id}><span>{item.content}</span><small>{dayText(item.updated_at)}</small>{phone?<MoreMenu label={`更多：${item.content}`} align="r" options={[{value:'no',label:'不再记住'}]} onSelect={()=>forget(item)}/>:<button type="button" className="sx-btn" disabled={blocked} aria-label={`不再记住：${item.content}`} onClick={()=>forget(item)}>不再记住</button>}</li>)}</ul>:<p className="sx-dim">暂无。对 AI 说「记住」即可保存。</p>}
          {legacy>0&&<p className="sx-dim">另有 {legacy} 条旧版记忆，「全部清除」时一并删除。</p>}</section>
        {files.length>0&&<section className="sx-card sx-sum">{shown?<><h3><button type="button" className="sx-up" onClick={()=>setOpen(null)}>AI 整理</button><ChevronRight size={16} aria-hidden="true"/><span>{shown.title}</span><small>{dayText(shown.day)}</small></h3><div className="sx-scroll">{text(shown.text)}</div></>
          :<><h3>AI 整理{summary&&<small>{dayText(summary.updated_at)} 更新</small>}</h3><div className="sx-scroll">{summary?text(summary.content):<p className="sx-dim">暂无概要。</p>}</div>
          {details.length>0&&<div className="sx-details"><h3>详细内容<small>{details.length} 段</small></h3><div>{details.map(part=><button key={part.id} type="button" onClick={()=>setOpen(part.id)}><span>{part.title}</span><small>{dayText(part.day)}</small><ChevronRight size={16} aria-hidden="true"/></button>)}</div></div>}</>}</section>}
      </div>}
    {clearing&&<Sure title="清除全部个人记忆？" note="清除后无法恢复，卡片修改记录也会一起删除。聊天仍会保留，后续聊天中可能重新记住。" yes="全部清除" busy={busy} onClose={()=>setClearing(false)} onYes={()=>void onClear().finally(()=>setClearing(false))}/>}
  </div>;
}

/** 导出成一个 Markdown 文件，内容就是这一页看到的 */
function save(kept:PersonalMemory[],files:PersonalMemory[]) {
  const day=(value:string)=>new Date(value).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'});
  const all=[...(kept.length?[`# 你要求记住的\n\n${kept.map(item=>`- ${item.content}（${day(item.updated_at)}）`).join('\n')}`]:[]),...files.map(item=>`# ${item.id===SUMMARY?'AI 整理':'详细内容'}\n\n${item.content.trim()}`)];
  const url=URL.createObjectURL(new Blob([`${all.join('\n\n')}\n`],{type:'text/markdown;charset=utf-8'})),link=document.createElement('a'),name=`个人记忆-${new Date().toLocaleDateString('sv')}.md`;
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  say(`已下载 ${name}`);
}
