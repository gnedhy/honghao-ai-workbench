import {Trophy, Library, ClipboardList,ClipboardCheck,PenLine,LibraryBig,WandSparkles,PanelsTopLeft,FolderKanban,LayoutDashboard,Columns3,CalendarDays} from "lucide-react";
import {AIRESULTS_PAGE_LABELS,type WorkbenchId,type AiresultsPage} from "./types";
export const sectionNavigation=[
 {id:"chat",label:"新聊天",description:"对话、工作模式及会话侧栏",icon:PenLine},
 {id:"knowledge",label:"知识库",description:"个人与公共知识内容",icon:LibraryBig},
 {id:"automation",label:"自动化",description:"技能与工作流管理",icon:WandSparkles},
 {id:"workbench",label:"工作台",description:"企业职能业务工具",icon:PanelsTopLeft},
 {id:"workmanagement",label:"工作管理",description:"工作看板与日历",icon:Columns3},
 {id:"tasks",label:"任务面板",description:"任务面板与工作模式。停用后将停止提供工作模式和任务入口，普通聊天仍可使用。",icon:FolderKanban},
] as const;
export const workbenches = [
  {
    id: "airesults",
    department: "AI小组",
    title: "AI成果共享",
    summary: "每月提报 AI 成果，评审定档后进入案例库，供全员查阅和借鉴。",
    icon: Trophy,

    modules: ["成果提报", "案例库", "提报管理", "成果评审"],
    source: "员工提报的成果、佐证材料与评审结果",
    output: "按期次公布的获奖名单与可借鉴的案例",
  },
  {
    id: "workmanagement",
    department: "AI小组",
    title: "工作管理",
    summary: "小组工作的看板与日历：跟踪状态、负责人、截止日期与子任务。",
    icon: Columns3,
    modules: ["看板", "日历"],
    source: "小组成员录入的工作任务与进展",
    output: "按状态分组的工作看板与按日期分布的日历",
  },
] as const;
export type WorkbenchDefinition=(typeof workbenches)[number];
export const workbenchPages={
 airesults:[{id:"overview",icon:LayoutDashboard},{id:"cases",icon:Library},{id:"submit",icon:PenLine},{id:"manage",icon:ClipboardList},{id:"review",icon:ClipboardCheck}],
 workmanagement:[{id:"board",icon:Columns3},{id:"calendar",icon:CalendarDays}],
} as const;
export const workbenchLabels={airesults:"AI成果共享",workmanagement:"工作管理"} as const;
export const workbenchSettings=workbenches.map(item=>({id:item.id,label:workbenchLabels[item.id],description:item.title}));
export function workbenchContext(id:WorkbenchId,pages:{airesults:AiresultsPage}) {
 const label=id==="airesults"?AIRESULTS_PAGE_LABELS[pages.airesults]:null;
 return `${workbenches.find(item=>item.id===id)?.title??"工作台"}${label?` / ${label}`:""}`;
}
