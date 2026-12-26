// 「今天要处理」每一类的图标和第二行文字，概览和首页面板共用。
import {CalendarDays,ClockAlert,UserCheck,UserRoundX,type LucideIcon} from 'lucide-react';
import type {TodoItem,TodoKind} from './workManagementProgress';
import type {Work} from './workManagementShared';

export const TODO_ICONS:Record<TodoKind,LucideIcon>={assign:UserRoundX,overdue:ClockAlert,today:CalendarDays,review:UserCheck};
/** 「逾期 1 天 · 等物业回复」「今天到期 · 紧急」「等你验收」。 */
export function TodoNote({item}:{item:TodoItem<Work>}) {
 if(item.kind==='assign')return <><b>负责人已离职</b> · 要重新指派</>;
 if(item.kind==='review')return <>等你验收</>;
 if(item.kind==='today')return <>今天到期{item.urgent&&<b> · 紧急</b>}</>;
 return <><b>逾期 {item.late} 天</b>{item.task.followUp&&' · '+item.task.followUp}</>;
}
