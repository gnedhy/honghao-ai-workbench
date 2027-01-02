import {createContext} from 'react';
/** 项目页开着、又能传资料时，把文件拖到页面上就进项目资料；拖到输入框上仍然是给这次聊天用 */
export const TeamDrop=createContext<((take:((files:File[])=>void)|null)=>void)|null>(null);
// 在团队项目里聊天时，看文件的窗口里能把这份放进项目资料。
/** 这段聊天所在的团队项目；不在团队项目里就是空 */
export const TeamShare=createContext<{id:string;title:string}|null>(null);
