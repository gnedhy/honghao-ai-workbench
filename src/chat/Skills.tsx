import {useContext,useEffect,useRef,useState} from 'react';
import {fetchJson,workspaceHeaders,workspaceJson} from '../api';
import {Blank} from '../components/Blank';
import {PluginIcon} from '../components/PluginIcon';
import {PageFind} from '../components/PageFind';
import {PageTabs} from '../components/PageTabs';
import {toast} from '../components/Toaster';
import {TopBar,type ScreenChromeProps} from '../components/TopBar';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {useUnsavedChanges} from '../components/Interaction';
import {confirmWorkbenchLeave} from '../components/interactionNavigation';
import {ChevronLeft,Plus,Search,Upload,Zap} from '../icons';
import {ModuleAccess} from '../moduleAccess';
import type {Project} from '../types';
import {Marked} from './Marked';
import {Ask} from './LinkParts';
import McpConnections from './McpConnections';
import {SkillPane,SkillUpload} from './SkillPane';
import {downloadSkill,keepSkill,PLUGIN_TAB,takePluginTab,listAllSkills,type Skill,type SkillDetail} from './skillsData';
import './fileLibrary.css';
import './plugins.css';

export type {Skill} from './skillsData';
type Kind='skills'|'links';
/** 自带的技能各给一句现成的话 */
const SAY:Record<string,string>={documents:'把会议记录排成通知',presentations:'把周报做成 5 页 PPT',pdf:'把这几份合同合成一份','skill-creator':'把我写周报的做法存下来'};
/** 还没有自己的技能时，给三件常见的事 */
const STARTERS=[['写周报','说一遍你平时怎么写，AI 照着写','教你写我的周报，以后都照我的做法写'],['核对单据','说清要核哪几项，AI 逐行帮你对','教你核对单据，以后都按我说的几项逐行对'],['回客户邮件','给两封你写过的，AI 学你的称呼和语气','教你回客户邮件，以后都用我的称呼和语气']] as const;
const said=(reason:unknown)=>reason instanceof Error?reason.message:'网络可能断了，再试一次';

function SkillList({owner,projects,onCreate,move}:{owner:string;projects:readonly Project[];onCreate?:(skill:Skill,text?:string)=>void;move:number}) {
  const [rows,setRows]=useState<Skill[]|null>(null),[missed,setMissed]=useState(0),[failure,setFailure]=useState(''),[turn,setTurn]=useState(0),[query,setQuery]=useState(''),find=query.trim();
  const live=useRef(projects);useEffect(()=>{live.current=projects;});
  const ids=projects.map(row=>row.id).join();
  useEffect(()=>{
    const stop=new AbortController();setFailure('');
    void listAllSkills(owner,live.current,stop.signal).then(found=>{if(!stop.signal.aborted){setRows(found.rows);setMissed(found.missed);}},reason=>{if(!stop.signal.aborted)setFailure(said(reason));});
    return()=>stop.abort();
  },[owner,ids,turn]);
  const patch=(id:string,change:Partial<Skill>)=>setRows(all=>all?.map(row=>row.id===id?{...row,...change}:row)??all);

  // 开关点了就生效；没存上再拨回来
  const [busy,setBusy]=useState<readonly string[]>([]);
  useUnsavedChanges(false,busy.length>0,'正在保存技能','workbench-before-leave');
  const save=async(skill:Skill,enabled:boolean|null)=>{
    if(busy.includes(skill.id))return;
    setBusy(all=>[...all,skill.id]);if(enabled!==null)patch(skill.id,{enabled});
    try{
      const back=enabled===null?await keepSkill(skill,owner):null;
      await fetchJson<void>('/api/skills/'+skill.id,workspaceJson('PATCH',{revision:skill.revision,enabled},owner));
      if(enabled===null){setReading(null);setRows(all=>all?.filter(row=>row.id!==skill.id)??all);toast(`已移除「${skill.title}」`,back?{action:{label:'撤销',onClick:()=>void back().then(()=>setTurn(n=>n+1),reason=>toast(said(reason),{tone:'error'}))}}:{});}
      else patch(skill.id,{revision:skill.revision+1});
    }catch(reason){if(enabled!==null)patch(skill.id,{enabled:skill.enabled});toast(said(reason),{tone:'error'});setTurn(n=>n+1);}
    finally{setBusy(all=>all.filter(id=>id!==skill.id));}
  };

  const [reading,setReading]=useState<string|null>(null),[detail,setDetail]=useState<SkillDetail|null>(null),[broken,setBroken]=useState(''),[again,setAgain]=useState(0),shown=rows?.find(row=>row.id===reading);
  useEffect(()=>{
    if(!reading)return;
    const stop=new AbortController();setDetail(null);setBroken('');
    void fetchJson<SkillDetail>('/api/skills/'+reading,{signal:stop.signal,headers:workspaceHeaders(owner)}).then(setDetail,reason=>{if(!stop.signal.aborted)setBroken(said(reason));});
    return()=>stop.abort();
  },[reading,owner,again]);

  const picker=useRef<HTMLInputElement>(null),[file,setFile]=useState<File|null>(null),[fresh,setFresh]=useState('');
  useEffect(()=>{if(!fresh)return;const timer=setTimeout(()=>setFresh(''),2600);return()=>clearTimeout(timer);},[fresh]);
  const maker=rows?.find(row=>row.slug==='skill-creator'&&row.enabled);
  const start=async(skill:Skill,text?:string)=>{if(await confirmWorkbenchLeave())onCreate?.(skill,text);};
  const make=onCreate&&maker?()=>void start(maker):undefined;

  const name=(id:string|null)=>projects.find(row=>row.id===id)?.title,where=(skill:Skill)=>skill.official?'OpenAI 官方':skill.builtin?'自带的':skill.project_id?name(skill.project_id)??'项目里用':'只有我能用';
  const found=(rows??[]).filter(row=>(row.title+' '+(row.description??'')).toLowerCase().includes(find.toLowerCase())),mine=found.filter(row=>!row.builtin),given=found.filter(row=>row.builtin);
  const card=(skill:Skill)=>{const ready=SAY[skill.slug??''];return <article key={skill.id} className="skill-card" data-fresh={fresh===skill.id||undefined}>
    <PluginIcon name={skill.title} size={44}/>{/* ds-allow: 卡片图标照定稿 */}
    <button type="button" className="skill-card__open" onClick={()=>setReading(skill.id)}><Marked text={skill.title} find={find}/></button>
    <p>{skill.description||'AI 需要时会用'}</p>
    {skill.builtin?onCreate&&ready&&skill.enabled&&<Ask tile text={ready} onAsk={text=>void start(skill,text)}/>
      :<><small>{!skill.enabled?'关着，AI 不会用':skill.project_id?`在「${name(skill.project_id)??'项目'}」里用`:'只有我能用'}</small>
        <button type="button" className="plugin-switch" role="switch" aria-checked={skill.enabled} aria-busy={busy.includes(skill.id)||undefined} aria-label={`${skill.title}，AI 需要时会用`} onClick={()=>void save(skill,!skill.enabled)}><i className="plugin-track"/></button></>}
  </article>;};
  const ask=make&&<button type="button" onClick={make}>让 AI 做一个</button>;
  return <>
    <div className="library-body" data-by={move}>
      {failure&&<div className="library-box"><Blank icon={<Search size={24}/>} title="技能没有读出来" action={<button type="button" onClick={()=>setTurn(n=>n+1)}>再试</button>}>{failure}</Blank></div>}
      {!rows&&!failure&&<div className="library-wait" role="status" aria-label="正在读取技能"><i className="is-list"/></div>}
      {missed>0&&<div className="library-waiting"><span>有 {missed} 个项目的技能没读出来</span><button type="button" className="is-dark" onClick={()=>setTurn(n=>n+1)}>再试</button></div>}
      {rows&&(find&&!found.length?<div className="library-box"><Blank icon={<Search size={24}/>} title={`没有找到「${find}」`} action={ask}>{make?'可以让 AI 帮你做一个':'换个词试试'}</Blank></div>:<>
        {mine.length>0?<section className="library-group"><h3>我加的<em>{mine.length}</em></h3><div className="skill-cards">{mine.map(card)}</div></section>
          :!find&&maker&&onCreate&&<section className="library-group"><h3>把你常做的事教给 AI</h3><div className="skill-cards">{STARTERS.map(([title,about,text])=><article key={title} className="skill-card is-starter"><PluginIcon name={title} size={44}/>{/* ds-allow: 卡片图标照定稿 */}<b>{title}</b><p>{about}</p><button type="button" className="pane-act" aria-label={`教 AI ${title}`} onClick={()=>void start(maker,text)}>教 AI 做</button></article>)}</div></section>}
        {given.length>0&&<section className="library-group"><h3>自带的</h3><div className="skill-cards">{given.map(card)}</div></section>}
      </>)}
    </div>
    <PageFind placeholder="搜技能，点 + 添加" value={query} onChange={setQuery} add={<WorkbenchOptionMenu className="page-find__menu" label="添加技能" value="" align="l" anchorSelector=".page-find" display={<Plus size={22}/>}
      options={[{value:'file',label:'上传技能文件',icon:<Upload size={22}/>},...(make?[{value:'make',label:'让 AI 帮我做一个',icon:<Zap size={22}/>}]:[])]} onSelect={value=>value==='file'?picker.current?.click():make?.()}/>}/>
    <input ref={picker} type="file" hidden accept=".md,.zip" onChange={event=>{const next=event.target.files?.[0];event.target.value='';if(next)setFile(next);}}/>
    {file&&<SkillUpload file={file} owner={owner} projects={projects} onPick={()=>picker.current?.click()} onClose={()=>setFile(null)} onAdded={id=>{setFile(null);setQuery('');setFresh(id);setTurn(n=>n+1);toast('加好了，AI 需要时就会用');}}/>}
    {shown&&<SkillPane key={shown.id} skill={shown} detail={detail?.id===shown.id?detail:null} failure={broken} where={where(shown)} busy={busy.includes(shown.id)} onClose={()=>setReading(null)} onRetry={()=>setAgain(n=>n+1)}
      onToggle={()=>void save(shown,!shown.enabled)} onDownload={()=>void downloadSkill(shown,owner).then(()=>toast('已下载'),reason=>toast(said(reason),{tone:'error'}))} onRemove={()=>void save(shown,null)} onUse={onCreate?()=>void start(shown):undefined}/>}
  </>;
}

export default function Skills({owner,projects,onCreate,onAsk,onBack,admin=false,grantKey,...chrome}:ScreenChromeProps&{owner:string;projects:Project[];grantKey:string;onCreate?:(skill:Skill,text?:string)=>void;onAsk?:(text:string)=>void;onBack:()=>void;admin?:boolean}) {
  const access=useContext(ModuleAccess),[picked,setPicked]=useState<Kind>('skills'),[move,setMove]=useState(0);
  useEffect(()=>{const take=()=>{const next=takePluginTab();if(next)setPicked(next);};take();window.addEventListener(PLUGIN_TAB,take);return()=>window.removeEventListener(PLUGIN_TAB,take);},[]);
  const tabs=[...(access.skills?[{id:'skills' as Kind,label:'技能'}]:[]),...(access.mcp?[{id:'links' as Kind,label:'连接器'}]:[])];
  const tab=tabs.some(row=>row.id===picked)?picked:tabs[0]?.id;
  const go=async(next:Kind)=>{if(next!==tab&&await confirmWorkbenchLeave()){setMove(next==='links'?1:-1);setPicked(next);}};
  return <main className="app-main library-page plugins-page">
    <TopBar {...chrome} title="插件" leading={<button type="button" className="icon-button page-home" aria-label="返回主页" onClick={onBack}><ChevronLeft size={22}/></button>} tabs={tabs.length>1&&<PageTabs label="插件" value={tab} items={tabs} onChange={next=>void go(next as Kind)}/>}/>
    {tab==='skills'?<SkillList key={owner} owner={owner} projects={projects.filter(row=>!row.removed)} onCreate={onCreate} move={move}/>:tab&&<McpConnections key={grantKey} owner={owner} admin={admin} move={move} onAsk={onAsk}/>}
  </main>;
}
