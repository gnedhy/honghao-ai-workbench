import type {ReactNode} from 'react';
import {MessageSquareReply} from 'lucide-react';
import {NewsBadge} from './NewsBadge';
import './NewsGroup.css';

/** 列表里的分组标题：有新消息的一组带角标，其余的一组右侧可以写说明。 */
export function NewsHead({title,count=0,label,children}:{title:ReactNode;count?:number;label?:string;children?:ReactNode}){
  return <div className="news-head"><strong>{title}</strong><NewsBadge count={count} label={label}/>{children&&<span>{children}</span>}</div>;
}
/** 行里多出来的一行：谁、说了什么、什么时候。 */
export function NewsLine({who,text,time}:{who?:string;text:string;time:string}){
  return <span className="news-line"><MessageSquareReply size={14} strokeWidth={1.75} aria-hidden="true"/>{who&&<b>{who}</b>}<span title={text}>{text}</span><time>{time}</time></span>;
}
/** 「N 人新回复」标签。 */
export function NewsTag({count}:{count:number}){return <span className="news-tag"><span className="num">{count}</span> 人新回复</span>;}
