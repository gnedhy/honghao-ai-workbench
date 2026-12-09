import type {TaskStatus} from '../types';

export const taskBoardGroups = [
  {id:'pending',label:'待执行',statuses:['created','queued']},
  {id:'running',label:'处理中',statuses:['running']},
  {id:'attention',label:'待跟进',statuses:['waiting','failed','blocked','stopped']},
  {id:'review',label:'待验收',statuses:['review']},
  {id:'completed',label:'已完成',statuses:['completed']},
] satisfies {id:string;label:string;statuses:TaskStatus[]}[];
