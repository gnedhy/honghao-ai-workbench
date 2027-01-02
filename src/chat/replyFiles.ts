import {createContext} from 'react';

/** 一条回复下方的文件卡片把自己的文件登记给正文，正文里指向同一文件的链接就能直接下载。 */
export type ReplyFiles={paths:string[];download:(path:string)=>void};
export const ReplyFilesSetter=createContext<((files:ReplyFiles|null)=>void)|null>(null);
export const ReplyFilesContext=createContext<ReplyFiles|null>(null);

/** 链接指向任务的 outputs/ 目录时返回其中的文件路径；网址、锚点和站内链接返回 null。 */
export function outputPath(href:string):string|null {
  if(/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(href))return null;
  let path=href.split(/[?#]/,1)[0];
  try{path=decodeURIComponent(path);}catch{/* 文件名里有单独的 % 时按原文匹配 */}
  return path.match(/(?:^|\/)outputs\/(.+)$/)?.[1]??null;
}
/** 正在排成图片：图片一律用浅色，不跟界面走 */
export const InPicture=createContext(false);
/** 正文属于哪条回复：看板和配图要按它去取；还在生成时没有编号 */
export type ReplySource={id?:string;pending?:boolean;/** 这条回复之后用户说的那句话 */answer?:string;ask?:(value:string)=>void};
export const ReplyMessage=createContext<ReplySource>({});
