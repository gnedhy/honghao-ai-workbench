// 「放到导航」的应用：每个账号记在这台设备上。导航里最多再放一个。
import {useSyncExternalStore} from 'react';
import type {WorkbenchId} from './types';

const key=(user:string)=>`ai-pinned-app:${user}`;
const listeners=new Set<()=>void>();
const read=(user:string)=>{try{return localStorage.getItem(key(user)) as WorkbenchId|null;}catch{return null;}};
export function pinApp(user:string,id:WorkbenchId|null){
  try{if(id)localStorage.setItem(key(user),id);else localStorage.removeItem(key(user));}catch{/* 存不下就不变 */}
  listeners.forEach(listener=>listener());
}
export const usePinnedApp=(user:string)=>useSyncExternalStore(listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},()=>read(user));
