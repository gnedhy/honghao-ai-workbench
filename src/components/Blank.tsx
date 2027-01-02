import type {ReactNode} from 'react';
import {useCompanion} from '../buddy/companion';
import {Perch} from '../buddy/Perch';
import {Search} from '../icons';
import './blank.css';

/** 空的、没找到、没读出来：图标、一句话、下一步。 */
export function Blank({icon,title,children,action,whole=false}:{icon:ReactNode;title:string;children?:ReactNode;action?:ReactNode;/** 整页还是空的：有伙伴就让它站出来，代替图标 */whole?:boolean}) {
  const perch=Boolean(useCompanion())&&whole;
  return <div className="blank">{perch?<i className="blank__card" aria-hidden="true"><Perch/><s/><s/></i>:<i aria-hidden="true">{icon}</i>}<b>{title}</b>{children&&<small>{children}</small>}{action}</div>;
}

/** 整块内容没读出来：说一句原因，给「再试一次」。 */
export const NotRead=({title='没有读出来',children='可能是网断了，连上后再试一次',onRetry}:{title?:string;children?:ReactNode;onRetry:()=>void})=>
  <div className="not-read" role="alert"><Blank icon={<Search size={24}/>} title={title} action={<button type="button" onClick={onRetry}>再试一次</button>}>{children}</Blank></div>;
