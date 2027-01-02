// 选负责人：新建时选、已有任务里指派，项目也用它。能选谁由后台给。
import {useState,type ReactNode} from 'react';
import {Search} from '../icons';
import type {WorkPerson} from '../api';
import {UserAvatar} from '../components/UserAvatar';
import '../components/textField.css';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {EmptyState} from '../components/WorkbenchLayout';

export function PersonMenu({people,value,name,disabled=false,label='负责人',display=name,onSelect}:{people:WorkPerson[];value?:string;name:string;disabled?:boolean;label?:string;display?:ReactNode;onSelect:(person:WorkPerson)=>void}) {
 const [query,setQuery]=useState(''),word=query.trim().toLowerCase();
 const shown=people.filter(person=>(person.name+' '+person.department).toLowerCase().includes(word));
 return <WorkbenchOptionMenu label={label} value="" options={[]} onSelect={()=>{}} onOpen={()=>setQuery('')} keepOpenOnContentChange className="wm-people" disabled={disabled} display={display}>
  {people.length>8&&<span className="text-field wm-people__find"><input type="text" aria-label="搜同事或部门" placeholder="搜同事或部门" value={query} onChange={event=>setQuery(event.target.value)}/></span>}
  {shown.map(person=><button type="button" key={person.id} data-option={person.id} aria-pressed={person.id===value} onClick={event=>{onSelect(person);const menu=event.currentTarget.closest('details');if(menu){menu.open=false;menu.querySelector('summary')?.focus({preventScroll:true});}}}>
   <UserAvatar className="wd-face is-row" user={{id:person.id,display_name:person.name,avatar_id:person.avatar_id}}/><span className="workbench-option-label"><span>{person.name}{person.department&&<small className="workbench-option-description">{person.department}</small>}</span></span></button>)}
  {!shown.length&&<EmptyState inline icon={Search} title="没有找到"/>}
 </WorkbenchOptionMenu>;
}
