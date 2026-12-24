import {SearchField} from "../components/SearchField";
import { BookOpen, CheckCircle2, Clock3, FileText, Plus, Search, ShieldCheck, Tags } from "lucide-react";
import { useState } from "react";
import { SegmentedControl } from "../components/SegmentedControl";
import { TopBar, type ScreenChromeProps } from "../components/TopBar";
import {EmptyState,PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import { knowledgeItems } from "../data";
import {useStaticJson} from "../useStaticJson";
import {LibraryTabs,useLibraryNav} from "../components/LibraryTabs";

const scopeByTab = { "个人": "个人知识", "公共": "公共知识" } as const;

type KnowledgeScreenProps = ScreenChromeProps & {
  scopeTab: keyof typeof scopeByTab;
  onScopeTabChange: (scope: keyof typeof scopeByTab) => void;
  selectedTitle: string;
  onSelectedTitleChange: (title: string) => void;
};

type KnowledgeContent=typeof import('./knowledgeContent.json');


export function KnowledgeScreen({ contextOpen, onOpenNavigation, onToggleContext, moduleMode, environment, taskReminder, scopeTab, onScopeTabChange, selectedTitle, onSelectedTitleChange }: KnowledgeScreenProps) {
  const nav = useLibraryNav();
  const [localQuery, setLocalQuery] = useState("");
  const query = nav ? nav.query : localQuery;
  const setQuery = nav ? nav.setQuery : setLocalQuery;
  const [knowledgeContent,error,retry]=useStaticJson<KnowledgeContent>(new URL('./knowledgeContent.json?no-inline',import.meta.url).href);
  const scope = scopeByTab[scopeTab];
  const normalizedQuery = query.trim().toLowerCase();
  const visibleItems = knowledgeItems.filter((item) => item.scope === scope && (!normalizedQuery || `${item.title} ${item.tags.join(" ")}`.toLowerCase().includes(normalizedQuery)));
  const activeItem = visibleItems.find((item) => item.title === selectedTitle) ?? visibleItems[0];
  const activeContent = activeItem && knowledgeContent ? knowledgeContent[activeItem.title as keyof KnowledgeContent] : null;

  return (
    <main className="app-main">
      <TopBar taskReminder={taskReminder} title="资料库" titleBadge={<span className="header-count">{knowledgeItems.filter((item) => item.scope === scope).length} 条知识</span>} tabs={<LibraryTabs/>} action={<button className="primary-button header-action" type="button"><Plus size={16} /><span>新建知识</span></button>} contextOpen={contextOpen} onOpenNavigation={onOpenNavigation} onToggleContext={onToggleContext} moduleMode={moduleMode} environment={environment} />
      <section className="workspace-layout workspace-layout--knowledge">
        <aside className="workspace-list-panel knowledge-index">
          <div className="workspace-panel-title knowledge-index__title"><div><h1>知识目录</h1><p>{scope === "个人知识" ? "只对你可见的沉淀" : "经审查发布的企业知识"}</p></div><div className="knowledge-scope"><SegmentedControl value={scopeTab} options={["个人", "公共"] as const} onChange={(value) => { onScopeTabChange(value); setQuery(""); onSelectedTitleChange(knowledgeItems.find((item) => item.scope === scopeByTab[value])?.title ?? ""); }} label="知识范围" /></div></div>
          <SearchField label="搜索知识" placeholder="搜索标题或标签" value={query} onValue={setQuery}/>
          <div className="workspace-list-summary"><span>{visibleItems.length} 条结果</span><span>按更新时间排序</span></div>
          <div className="item-list knowledge-item-list">
            {visibleItems.map((item) => <button className={activeItem?.title === item.title ? "list-item knowledge-list-item is-active" : "list-item knowledge-list-item"} type="button" key={item.title} onClick={() => onSelectedTitleChange(item.title)}><FileText className="knowledge-list-item__icon" size={18} /><span className="knowledge-list-item__copy"><strong>{item.title}</strong><small><time>{item.updated}</time><span>{item.tags[0]}</span></small></span></button>)}
            {visibleItems.length === 0 && <EmptyState icon={Search} className="workspace-empty" title="没有匹配内容"/>}
          </div>
        </aside>
        {error?<PageState error className="workspace-detail-empty" onRetry={retry}>知识正文读取失败，请重试。</PageState>:!knowledgeContent?<WorkbenchLoading local title="正在读取知识正文…"/>:activeItem && activeContent ? <article className="document-editor knowledge-reader" key={activeItem.title}>
          <header className="knowledge-reader__header"><div className="knowledge-reader__kicker"><span>{activeItem.scope}</span><span>{activeContent.category}</span></div><h1>{activeItem.title}</h1><p>{activeContent.summary}</p><div className="knowledge-reader__meta"><span><Clock3 size={14} />更新于 {activeItem.updated}</span><span><CheckCircle2 size={14} />{activeContent.status}</span><span><ShieldCheck size={14} />来源可追溯</span></div></header>
          <div className="knowledge-reader__layout">
            <nav className="document-outline" aria-label="本文目录"><span>本文目录</span><a href="#knowledge-overview">适用范围</a><a href="#knowledge-structure">知识结构</a><a href="#knowledge-source">来源与标签</a></nav>
            <div className="document-body document-body--knowledge">
              <section id="knowledge-overview" className="knowledge-lead"><BookOpen size={18} /><div><h2>适用范围</h2><p>{activeContent.overview}</p></div></section>
              <section id="knowledge-structure" className="knowledge-section"><div className="knowledge-section__heading"><span>结构</span><h2>知识结构</h2></div><ol className="knowledge-structure">{activeContent.structure.map(([title, body], index) => <li key={title}><span>{String(index + 1).padStart(2, "0")}</span><div><strong>{title}</strong><p>{body}</p></div></li>)}</ol></section>
              <section id="knowledge-source" className="knowledge-source"><div><ShieldCheck size={18} /><span><strong>来源说明</strong><p>{activeContent.source}</p></span></div><div className="knowledge-tags"><Tags size={16} />{activeItem.tags.map((tag) => <span key={tag}>{tag}</span>)}</div></section>
            </div>
          </div>
        </article> : <EmptyState icon={BookOpen} className="workspace-detail-empty" title="选择知识开始阅读"/>}
      </section>
    </main>
  );
}
