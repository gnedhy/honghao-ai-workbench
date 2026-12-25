import {Trophy, Library, ClipboardList,ClipboardCheck,PenLine,LibraryBig,WandSparkles,PanelsTopLeft,FolderKanban,LayoutDashboard,Columns3,UsersRound,ChartNoAxesGantt,NotebookText,type LucideIcon} from "lucide-react";
import {AIRESULTS_PAGE_LABELS,WORK_MANAGEMENT_PAGE_LABELS,type CurrentUser,type WorkbenchId,type WorkbenchPages} from "./types";
export const sectionNavigation=[
 {id:"chat",label:"新聊天",description:"对话、工作模式及会话侧栏",icon:PenLine},
 {id:"knowledge",label:"知识库",description:"个人与公共知识内容",icon:LibraryBig},
 {id:"automation",label:"自动化",description:"技能与工作流管理",icon:WandSparkles},
 {id:"workbench",label:"工作台",description:"企业职能业务工具",icon:PanelsTopLeft},
 {id:"tasks",label:"任务面板",description:"任务面板与工作模式。停用后将停止提供工作模式和任务入口，普通聊天仍可使用。",icon:FolderKanban},
] as const;
/** 数组的先后就是首页面板的先后，由产品定：AI成果共享、数字员工、团队工作。数字员工登记时插在中间。 */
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
    title: "团队工作",
    summary: "排任务、跟项目进度，每周总结由 AI 先写一稿。",
    icon: UsersRound,
    modules: ["概览", "工作安排", "项目进度", "每周总结"],
    source: "团队成员录入的任务与进展",
    output: "按状态分组的任务看板与按日期分布的日历",
  },
] as const;
export type WorkbenchDefinition=(typeof workbenches)[number];
/** minLevel：需要的最低授权等级；ready:false：还没做好，不显示入口也进不去。 */
type PageEntry<Page extends string>={id:Page;icon:LucideIcon;minLevel?:number;ready?:false};
export const workbenchPages:{[Id in WorkbenchId]:PageEntry<WorkbenchPages[Id]>[]}={
 airesults:[{id:"overview",icon:LayoutDashboard},{id:"cases",icon:Library},{id:"submit",icon:PenLine},{id:"manage",icon:ClipboardList,minLevel:3},{id:"review",icon:ClipboardCheck,minLevel:3}],
 workmanagement:[{id:"overview",icon:LayoutDashboard},{id:"arrange",icon:Columns3},{id:"projects",icon:ChartNoAxesGantt},{id:"weekly",icon:NotebookText}],
};
const pageLabels:{[Id in WorkbenchId]:Record<WorkbenchPages[Id],string>}={airesults:AIRESULTS_PAGE_LABELS,workmanagement:WORK_MANAGEMENT_PAGE_LABELS};
export const firstWorkbenchPages:WorkbenchPages={airesults:"overview",workmanagement:"overview"};
export function workbenchPageLabel(id:WorkbenchId,pages:WorkbenchPages) {return (pageLabels[id] as Record<string,string>)[pages[id]];}
/** 侧栏里这个账号能看到的页面。 */
export function visibleWorkbenchPages(id:WorkbenchId,user:Pick<CurrentUser,"is_system_admin"|"scope_levels">) {
 const level=user.is_system_admin?4:(user.scope_levels as Partial<Record<string,number>>)[id]??0;
 return (workbenchPages[id] as PageEntry<string>[]).filter(page=>page.ready!==false&&level>=(page.minLevel??0)).map(page=>({...page,label:(pageLabels[id] as Record<string,string>)[page.id]}));
}
export const workbenchLabels={airesults:"AI成果共享",workmanagement:"团队工作"} as const;
export const workbenchSettings=workbenches.map(item=>({id:item.id,label:workbenchLabels[item.id],description:item.title}));
export function workbenchContext(id:WorkbenchId,pages:WorkbenchPages) {
 return `${workbenches.find(item=>item.id===id)?.title??"工作台"} / ${workbenchPageLabel(id,pages)}`;
}
