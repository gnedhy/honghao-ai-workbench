import type {WorkPerson} from '../api';
import type {ProjectColor,ProjectIcon} from '../types';

export type ProjectForm={id?:string;name:string;owner:string;ownerUserId?:string;start:string;end:string;ended:boolean;revision?:number;icon?:ProjectIcon;color?:ProjectColor};
export type ProjectAsk={form:ProjectForm;people:WorkPerson[];/** 别的项目叫什么 */names:string[];/** 新建时跟着说的名字、日期、负责人 */said?:string};
/** 项目页点「新建项目」「编辑项目」：底部输入框听到就换成卡片 */
export const PROJECT_CARD='project-card';
export const openProjectCard=(ask:ProjectAsk)=>window.dispatchEvent(new CustomEvent<ProjectAsk>(PROJECT_CARD,{detail:ask}));
/** 输入框里说「新建一个项目」：团队工作接住，带着后面说的话打开卡片 */
export const MAKE_PROJECT='make-project';
/** 日历某天上点「+」：底部输入框等着写那天要做的事 */
export const PLAN_DAY='plan-day';
export const planDay=(date:string)=>window.dispatchEvent(new CustomEvent<string>(PLAN_DAY,{detail:date}));
