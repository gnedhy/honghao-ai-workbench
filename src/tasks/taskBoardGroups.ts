import {CheckCircle2, Circle, CirclePause, ClipboardCheck, LoaderCircle} from 'lucide-react';
import type {TaskStatus} from '../types';

export const taskBoardGroups = [
  {id:'pending',label:'待执行',statuses:['created','queued'],icon:Circle},
  {id:'running',label:'处理中',statuses:['running'],icon:LoaderCircle},
  {id:'attention',label:'待跟进',statuses:['waiting','failed','blocked','stopped'],icon:CirclePause},
  {id:'review',label:'待验收',statuses:['review'],icon:ClipboardCheck},
  {id:'completed',label:'已完成',statuses:['completed'],icon:CheckCircle2},
] satisfies {id:string;label:string;statuses:TaskStatus[];icon:typeof Circle}[];
