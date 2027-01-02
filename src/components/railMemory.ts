// 收起侧栏后的项目图标：每个账号记在这台设备上，刷新时先照上次的摆好，不等数据。只记编号和图标，不记名字。
import {useEffect,useState} from 'react';
import type {ProjectIcon} from '../types';

type Mark={id:string;icon?:ProjectIcon};
type Kept={team:Mark[];mine:Mark[]};
const key=(user:string)=>`honghao-sidebar-rail:${user}`;
const list=(value:unknown):Mark[]=>Array.isArray(value)?value.filter((row):row is Mark=>typeof row?.id==='string').slice(0,8):[];
const read=(user:string):Kept=>{try{const kept=JSON.parse(localStorage.getItem(key(user))??'{}') as Partial<Kept>;return {team:list(kept.team),mine:list(kept.mine)};}catch{return {team:[],mine:[]};}};
/** 传进来的是这次读到的；还没读到就传 null，拿回上次记住的 */
export function useRailMemory(user:string,team:Mark[]|null,mine:Mark[]|null):Kept{
  const [kept]=useState(()=>read(user));
  const now=JSON.stringify({team:team&&list(team).map(({id,icon})=>({id,icon})),mine:mine&&list(mine).map(({id,icon})=>({id,icon}))});
  useEffect(()=>{
    const next=JSON.parse(now) as {team:Mark[]|null;mine:Mark[]|null};if(!next.team&&!next.mine)return;
    const last=read(user);try{localStorage.setItem(key(user),JSON.stringify({team:next.team??last.team,mine:next.mine??last.mine}));}catch{/* 存不下，下次就等数据 */}
  },[now,user]);
  return kept;
}
