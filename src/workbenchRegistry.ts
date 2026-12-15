import {Trophy, Library, ClipboardList, ChartNoAxesCombined,Boxes,FlaskConical,BadgeDollarSign,PenLine,LibraryBig,WandSparkles,PanelsTopLeft,FolderKanban,LayoutDashboard,Database,Columns2,PackageCheck,Coins,Calculator,Sigma,FileText} from "lucide-react";
import {PROCUREMENT_PAGE_LABELS,RESEARCH_PAGE_LABELS,SALES_PAGE_LABELS,AIRESULTS_PAGE_LABELS,type WorkbenchId,type ProcurementPage,type ResearchPage,type SalesPage,type AiresultsPage} from "./types";
export const sectionNavigation=[
 {id:"chat",label:"新聊天",description:"对话、工作模式及会话侧栏",icon:PenLine},
 {id:"knowledge",label:"知识库",description:"个人与公共知识内容",icon:LibraryBig},
 {id:"automation",label:"自动化",description:"技能与工作流管理",icon:WandSparkles},
 {id:"workbench",label:"工作台",description:"企业职能业务工具",icon:PanelsTopLeft},
 {id:"tasks",label:"任务面板",description:"任务面板与工作模式。停用后将停止提供工作模式和任务入口，普通聊天仍可使用。",icon:FolderKanban},
] as const;
export const workbenches = [
  {
    id: "management",
    department: "总经办",
    title: "经营数据分析",
    summary: "汇总销售、采购、成本与费用数据，形成面向经营决策的管理视图。",
    icon: ChartNoAxesCombined,

    modules: ["销售与回款分析", "采购与成本趋势", "部门经营对比"],
    source: "销售、采购、库存及财务系统的已确认数据",
    output: "经营概览、趋势变化与待关注事项",
  },
  {
    id: "procurement",
    department: "采购部",
    title: "原料价格管理",
    summary: "维护原料采购价格，跟踪价格波动与历史版本。",
    icon: Boxes,

    modules: ["供应商报价归集", "到厂成本计算", "价格波动提示"],
    source: "供应商报价、采购订单及运输费用",
    output: "经采购确认的原料成本基线",
  },
  {
    id: "research",
    department: "研发部",
    title: "产品成本计算",
    summary: "按行情价格与库存价格分别核算配方原料成本，计入各层收率。",
    icon: FlaskConical,

    modules: ["配方版本管理", "批次成本模拟", "成本差异对比"],
    source: "配方 BOM、原料成本基线及工艺参数",
    output: "供研发与财务复核的产品成本估算",
  },
  {
    id: "sales",
    department: "销售部",
    title: "产品报价管理",
    summary: "查阅产品成本与报价参考，对比不同成本口径并查看价格历史。",
    icon: BadgeDollarSign,

    modules: ["双成本与报价对比", "产品价格历史", "报价系数测算调整"],
    source: "研发产品成本、采购原料价格与报价参数",
    output: "可追溯的产品报价参考与测算记录",
  },
  {
    id: "airesults",
    department: "AI小组",
    title: "AI成果共享",
    summary: "每月提报 AI 成果，评审定档后进入案例库，供全员查阅和借鉴。",
    icon: Trophy,

    modules: ["成果提报", "案例库", "提报管理"],
    source: "员工提报的成果、佐证材料与评审结果",
    output: "按期次公布的获奖名单与可借鉴的案例",
  },
] as const;
export type WorkbenchDefinition=(typeof workbenches)[number];
export const workbenchPages={
 procurement:[{id:"dashboard",icon:LayoutDashboard},{id:"materials",icon:Database},{id:"distribution",icon:Columns2},{id:"batches",icon:PackageCheck}],
 research:[{id:"dashboard",icon:LayoutDashboard},{id:"materials",icon:Coins},{id:"products",icon:Database},{id:"formulas",icon:Columns2},{id:"history",icon:PackageCheck}],
 sales:[{id:"dashboard",icon:LayoutDashboard},{id:"calculate",icon:Calculator},{id:"estimator",icon:Sigma},{id:"quotes",icon:FileText}],
 airesults:[{id:"overview",icon:LayoutDashboard},{id:"cases",icon:Library},{id:"submit",icon:PenLine},{id:"manage",icon:ClipboardList}],
} as const;
export const workbenchLabels={management:"总经办工作台",procurement:"采购工作台",research:"研发工作台",sales:"销售工作台",airesults:"AI成果共享"} as const;
/** 2026-12 起正式服务器只用 AI成果共享；这些工作台保留代码与数据，关闭时不在设置里列出 */
export const RETIRED_WORKBENCHES:readonly WorkbenchId[]=["management","procurement","research","sales"];
export const workbenchSettings=workbenches.map(item=>({id:item.id,label:workbenchLabels[item.id],description:item.id==="management"?"成本经营分析":item.title}));
export function procurementNavigationPage(page:ProcurementPage) {return page==="updates"?"materials":page==="history"?"batches":page;}
export function workbenchContext(id:WorkbenchId,pages:{procurement:ProcurementPage;research:ResearchPage;sales:SalesPage;airesults:AiresultsPage}) {
 const label=id==="procurement"?PROCUREMENT_PAGE_LABELS[pages.procurement]:id==="research"?RESEARCH_PAGE_LABELS[pages.research]:id==="sales"?SALES_PAGE_LABELS[pages.sales]:id==="airesults"?AIRESULTS_PAGE_LABELS[pages.airesults]:null;
 return `${workbenches.find(item=>item.id===id)?.title??"工作台"}${label?` / ${label}`:""}`;
}
