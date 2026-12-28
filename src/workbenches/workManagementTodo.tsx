// 「今天要处理」每一类的图标和第二行文字，概览和首页面板共用。
import {CalendarDays,ClockAlert,UserCheck,UserRoundX,type LucideIcon} from 'lucide-react';
import type {TodoItem,TodoKind} from './workManagementProgress';
import type {Work} from './workManagementShared';

export const TODO_ICONS:Record<TodoKind,LucideIcon>={assign:UserRoundX,overdue:ClockAlert,today:CalendarDays,review:UserCheck};
/** owner：别人的任务写上负责人。「逾期 1 天 · 等物业回复」「今天到期 · 紧急」「等你验收」。 */
export function TodoNote({item,owner=false}:{item:TodoItem<Work>;owner?:boolean}) {
 const who=owner&&' · '+item.task.owner;
 if(item.kind==='assign')return <><b>负责人已离职</b> · 要重新指派{who}</>;
 if(item.kind==='review')return <>等你验收{who}</>;
 if(item.kind==='today')return <>今天到期{item.urgent&&<b> · 紧急</b>}{who}</>;
 return <><b>逾期 {item.late} 天</b>{who}{item.task.followUp&&' · '+item.task.followUp}</>;
}
