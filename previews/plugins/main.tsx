import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowLeft,BookOpen,ChevronRight,Factory,Files,FileText,FolderKanban,PanelsTopLeft,Plus,Presentation,Puzzle,Search,ShieldCheck,SquarePen,Upload,UsersRound,WandSparkles,X} from 'lucide-react';
import {Drawer} from '../../src/components/Drawer';
import {SegmentedControl} from '../../src/components/SegmentedControl';
import {Switch} from '../../src/components/Switch';
import {TopBar} from '../../src/components/TopBar';
import '../../src/styles.css';
import '../../src/chat/skills.css';
import './preview.css';

// Layout fixtures only. No API requests, credentials, installations or persistent writes.
const skills=[
 {name:'Documents（适配版）',description:'创建、编辑和检查 Word 文档。',icon:FileText},
 {name:'Presentations（适配版）',description:'创建、编辑和检查演示文稿。',icon:Presentation},
 {name:'PDF',description:'读取、创建和检查 PDF 文档。',icon:Files},
 {name:'Skill Creator',description:'通过对话创建和完善可重复使用的技能。',icon:WandSparkles},
];
const services=[
 {name:'CRM',description:'客户业务信息',icon:UsersRound,scope:'客户、商机、跟进记录',question:'例如：汇总我负责的商机进展。'},
 {name:'MES',description:'生产执行信息',icon:Factory,scope:'工单、生产进度、报工记录',question:'例如：查询指定工单的当前进度。'},
];
function Preview(){
 const [tab,setTab]=useState<'技能'|'MCP'>('技能'),[admin,setAdmin]=useState(true),[query,setQuery]=useState(''),[detail,setDetail]=useState<number|null>(null),[enabled,setEnabled]=useState([true,true,true,false]),[nav,setNav]=useState(false),[notice,setNotice]=useState('');
 const records=tab==='技能'?skills:services;
 const selected=detail===null?null:records[detail];
 function switchTab(value:'技能'|'MCP'){setTab(value);setQuery('');setDetail(null);setNotice('')}
 return <div className="plugin-preview">
  <aside className={`plugin-nav${nav?' is-open':''}`} aria-label="导航预览">
   <div className="plugin-brand"><img src="/brand-gold-20261022.svg" alt=""/><strong>宏昊化工</strong><span>预览</span><button className="icon-button plugin-nav-close" aria-label="关闭导航" onClick={()=>setNav(false)}><X size={18}/></button></div>
   <a className="nav-row" href="/"><SquarePen size={18}/>新聊天</a><button className="nav-row is-active" aria-current="page" onClick={()=>setNav(false)}><Puzzle size={18}/>插件</button>
   <a className="nav-row" href="/"><PanelsTopLeft size={18}/>工作台</a><a className="nav-row" href="/"><Files size={18}/>资料空间</a><a className="nav-row" href="/"><FolderKanban size={18}/>任务面板</a>
   <div className="plugin-nav-note"><p>导航位置保持不变</p><p>原“技能”入口归入“插件”</p></div><a className="plugin-return" href="/"><ArrowLeft size={16}/>返回当前系统</a>
  </aside>
  {nav&&<button className="plugin-nav-backdrop" aria-label="收起导航" onClick={()=>setNav(false)}/>}
  <main className="app-main">
   <TopBar title="插件" subtitle="设计预览" tabs={null} contextOpen={false} contextEnabled={false} moduleMode="active" environment={null} onOpenNavigation={()=>setNav(true)} onToggleContext={()=>{}} action={<label className="preview-role">预览视角<select aria-label="预览视角" value={admin?'admin':'user'} onChange={e=>{setAdmin(e.target.value==='admin');setDetail(null);setNotice('')}}><option value="admin">管理员</option><option value="user">普通用户</option></select></label>}/>
   <div className="plugin-page">
    <header className="plugin-heading"><h1>插件</h1><p>管理常用技能与外部系统连接。</p></header>
    <div className="plugin-tabs"><SegmentedControl label="插件类型" value={tab} options={['技能','MCP'] as const} onChange={switchTab}/></div>
    <div className="plugin-section-heading"><div><h2>{tab==='技能'?'我的技能':'MCP 连接'}</h2><p>{tab==='技能'?'把常用工作方法交给 AI，沿用已有的技能和创建流程。':admin?'管理员配置服务并分配可用范围，用户在授权范围内启用。':'由管理员配置并授权后，可以在这里启用连接。'}</p></div></div>
    <div className="skills-toolbar plugin-toolbar"><label className="skills-search"><Search size={16}/><input aria-label={tab==='技能'?'搜索技能':'搜索 MCP'} placeholder={tab==='技能'?'搜索技能':'搜索 MCP'} value={query} onChange={e=>setQuery(e.target.value)}/></label>{tab==='技能'&&<><button className="secondary-button" onClick={()=>setNotice('上传技能沿用现有 .md / .zip 上传流程，本预览不提交文件。')}><Upload size={16}/>上传技能</button><button className="primary-button" onClick={()=>setNotice('创建技能沿用现有工作会话和 Skill Creator，本预览不调用模型。')}><Plus size={16}/>创建技能</button></>}</div>
    {tab==='MCP'&&<div className="plugin-status-note"><ShieldCheck size={16}/><p>{admin?'CRM 和 MES 为首批候选，目前尚未接入。完成隔离测试后再发布给获授权用户。':'当前没有已授权且完成测试的 MCP 服务。CRM 和 MES 仍在接入准备阶段。'}</p></div>}
    {tab==='技能'?<div className="skills-list">{skills.map((skill,index)=>skill.name.toLowerCase().includes(query.toLowerCase())&&<button className="skills-row" key={skill.name} onClick={()=>setDetail(index)}><span className="skills-icon"><skill.icon size={22}/></span><span className="skills-row-text"><strong>{skill.name}</strong><small>{skill.description}</small></span><small className="skills-status">{enabled[index]?'已启用':'未启用'}</small><ChevronRight size={15}/></button>)}</div>:admin?<div className="plugin-connections">{services.map((service,index)=>service.name.toLowerCase().includes(query.toLowerCase())&&<button className="plugin-connection" key={service.name} onClick={()=>setDetail(index)}><span className="skills-icon"><service.icon size={22}/></span><span><strong>{service.name}</strong><small>{service.description}</small></span><span className="plugin-pending">待接入</span><span className="plugin-detail-link">接入准备<ChevronRight size={15}/></span></button>)}</div>:<div className="plugin-empty"><Puzzle size={28}/><h3>暂无可用连接</h3><p>服务测试完成并获得授权后，会显示在这里。</p></div>}
    {(tab==='技能'||admin)&&!records.some(item=>item.name.toLowerCase().includes(query.toLowerCase()))&&<div className="plugin-empty"><Search size={24}/><h3>没有匹配结果</h3><p>试试其他名称。</p></div>}
    <p role="status" className="plugin-notice">{notice}</p>
    <p className="plugin-preview-note">布局与交互预览 · 技能开关仅改变本页状态 · 不连接 CRM / MES</p>
   </div>
  </main>
  {selected&&detail!==null&&<Drawer title={tab==='技能'?'技能详情':'接入准备'} className="skill-detail" bodyClassName="skill-detail-body" onClose={()=>setDetail(null)}><div className="skill-detail-heading"><span className="skills-icon"><selected.icon size={24}/></span><div><h2>{selected.name}</h2><span>{tab==='技能'?'沿用现有技能':'MCP 服务 · 待接入'}</span></div></div><p className="skill-description">{selected.description}</p>{tab==='技能'?<><div className="skills-detail-toggle"><div><strong>在对话中使用</strong><p>启用后可在聊天和工作模式中选择。</p></div><Switch aria-label="在对话中使用技能" aria-checked={enabled[detail]} onClick={()=>setEnabled(old=>old.map((v,i)=>i===detail?!v:v))}/></div><p className="plugin-preview-note">正式页面继续使用当前技能说明、技能包文件与来源信息，不新增一套技能管理逻辑。</p></>:<><dl className="plugin-service-meta"><div><dt>配置方</dt><dd>系统管理员</dd></div><div><dt>服务地址</dt><dd>待提供并核对</dd></div><div><dt>拟查询内容</dt><dd>{services[detail].scope}<small>候选范围，待接口和权限确认</small></dd></div><div><dt>使用范围</dt><dd>管理员授权的用户<small>启用连接不增加源系统权限</small></dd></div></dl><section className="plugin-test-plan"><h3>启用前测试</h3><p>先核对连接与工具返回，再验证业务权限、连续追问和失权后的访问限制。</p><p>{services[detail].question}</p><span>尚未测试</span></section><div className="skills-detail-toggle"><div><strong>用户启用</strong><p>服务测试完成并获授权后开放。</p></div><Switch aria-label="启用 MCP 连接" aria-checked={false} disabled/></div></>}</Drawer>}
 </div>;
}
createRoot(document.getElementById('root')!).render(<Preview/>);
