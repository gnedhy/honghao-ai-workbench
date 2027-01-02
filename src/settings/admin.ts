import {useCallback,useEffect,useState} from 'react';
import {fetchAdminModuleSettings,fetchDepartments,fetchDirectory,fetchUsers} from '../api';
import type {AdminModuleSettings,CurrentUser,DirectoryStatus,ManagedUser,OrganizationDepartment} from '../types';

/** 管理员几页共用的数据：账号、部门、通讯录和功能开关。 */
export function useAdmin(me:CurrentUser,onUserChanged:(user:CurrentUser)=>void) {
  const [state,setState]=useState<'loading'|'ready'|'error'>('loading'),[again,setAgain]=useState(0);
  const [users,setUsers]=useState<ManagedUser[]>([]),[departments,setDepartments]=useState<OrganizationDepartment[]>([]),[directory,setDirectory]=useState<DirectoryStatus|null>(null),[settings,setSettings]=useState<AdminModuleSettings|null>(null);
  const admin=me.is_system_admin;
  useEffect(()=>{
    if(!admin)return;
    let live=true;setState('loading');
    void Promise.all([fetchUsers(),fetchAdminModuleSettings(),fetchDepartments(),fetchDirectory()]).then(([people,modules,groups,contacts])=>{if(live){setUsers(people);setSettings(modules);setDepartments(groups);setDirectory(contacts);setState('ready');}}).catch(()=>{if(live)setState('error');});
    return()=>{live=false;};
  },[admin,again]);
  const put=useCallback((user:ManagedUser)=>{setUsers(current=>current.some(item=>item.id===user.id)?current.map(item=>item.id===user.id?user:item):[...current,user]);if(user.id===me.id)onUserChanged(user);},[me.id,onUserChanged]);
  const refresh=useCallback(async()=>{
    const [groups,people,contacts]=await Promise.all([fetchDepartments(),fetchUsers(),fetchDirectory()]);
    setDepartments(groups);setUsers(people);setDirectory(contacts);
    const mine=people.find(item=>item.id===me.id);if(mine)onUserChanged(mine);
  },[me.id,onUserChanged]);
  return {state,again:()=>setAgain(value=>value+1),users,departments,directory,settings,setSettings,put,refresh};
}
export type Admin=ReturnType<typeof useAdmin>;
