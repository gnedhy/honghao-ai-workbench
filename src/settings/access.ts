import {moduleAccess,workbenchAllowed} from '../moduleAccess';
import {WORK_ROLE_LABELS,type AccessLevel,type AccessScope,type AdminModuleSettings,type ManagedUser,type ModuleId,type ModuleMode,type ModuleStatus,type ModuleVisibility,type OrganizationDepartment,type WorkbenchId,type WorkbenchStatus,type WorkDuties,type WorkDutyChoice} from '../types';

export type Levels=Partial<Record<AccessScope,AccessLevel>>;
export type AccessDraft=Pick<ManagedUser,'is_system_admin'|'scope_levels'>&{ai_enabled:boolean;disabled_workbenches:WorkbenchId[]};
export const KNOWLEDGE_ROLES:Record<AccessLevel,string>={2:'查看',3:'编辑',4:'管理'};
export const AIRESULTS_ROLES:Record<AccessLevel,string>={2:'提报',3:'评审',4:'管理'};
export type AccessItem={id:string;name:string;on:boolean;role?:string};
export type AccessChange={id:string;name:string;kind:'新增'|'调整'|'取消';note?:string};

/** 一个人能用什么。split 时把连接器拆成客户管理和生产系统，管理员改权限时看的是这份。 */
export function accessItems(access:ModuleVisibility,running:(id:ModuleId)=>boolean,levels:Levels,admin:boolean,benches:Partial<Record<WorkbenchId,boolean>>,split=false):AccessItem[] {
  const own=(scope:AccessScope)=>access.mcp&&(levels[scope]??0)>=2;
  const rows:[ModuleId,string,string,boolean,string?][]=[
    ['chat','chat','聊天',access.chat],['tasks','tasks','AI工作',access.tasks],['library','library','文件',access.library],['knowledge','knowledge','第二大脑',access.knowledge,KNOWLEDGE_ROLES[admin?4:levels.knowledge??2]],['skills','skills','技能',access.skills],
    ...(split?[['mcp','crm','客户管理',own('crm')],['mcp','mes','生产系统',own('mes')]] as [ModuleId,string,string,boolean][]:[['mcp','mcp','连接器',access.mcp]] as [ModuleId,string,string,boolean][]),
  ];
  // 团队工作的层级对管理员同样有效，按选的写
  const apps:[WorkbenchId,string,string][]=[['airesults','AI成果共享',AIRESULTS_ROLES[admin?4:levels.airesults??2]],['workmanagement','团队工作',WORK_ROLE_LABELS[levels.workmanagement??2]]];
  return [...rows.filter(([module])=>running(module)).map(([,id,name,on,role])=>({id,name,on,role:on?role:undefined})),
    ...(running('workbench')?apps.filter(([id])=>benches[id]!==undefined).map(([id,name,role])=>({id,name,on:!!benches[id],role:benches[id]?role:undefined})):[])];
}

/** 保存前后比一比，列出改了哪几项，还有哪些能用的没变。 */
export function accessChanges(user:ManagedUser,draft:AccessDraft,{moduleStatuses,workbenchStatuses,settings,range}:{moduleStatuses:ModuleStatus[];workbenchStatuses:WorkbenchStatus[];settings:AdminModuleSettings|null;range?:string}):{changes:AccessChange[];kept:string[]} {
  const modes=new Map<ModuleId,ModuleMode>(moduleStatuses.map(item=>[item.id,item.mode]));
  settings?.modules.forEach(item=>modes.set(item.id,item.current_mode));
  const statuses=[...modes].map(([id,mode])=>({id,mode})) as ModuleStatus[],running=(id:ModuleId)=>(modes.get(id)??'off')!=='off';
  const benches=(['airesults','workmanagement'] as const).filter(id=>(settings?.workbenches.find(item=>item.id===id)?.current_mode??workbenchStatuses.find(item=>item.id===id)?.mode??'off')!=='off');
  const list=(value:AccessDraft)=>[...accessItems(moduleAccess({...user,...value},statuses),running,value.scope_levels,value.is_system_admin,Object.fromEntries(benches.map(id=>[id,workbenchAllowed({...user,...value},id)])),true),{id:'system-admin',name:'系统管理员',on:value.is_system_admin}].map(item=>item.id==='library'?{...item,name:'资料库'}:item) as AccessItem[];
  const before=new Map(list({...user,ai_enabled:!!user.ai_enabled,disabled_workbenches:user.disabled_workbenches??[]}).map(item=>[item.id,item]));
  const after=list(draft),changes=after.flatMap<AccessChange>(item=>{
    const was=before.get(item.id);
    if(item.on!==!!was?.on)return [{id:item.id,name:item.name,kind:item.on?'新增':'取消',note:item.on?item.role:undefined}];
    return item.on&&was?.role!==item.role?[{id:item.id,name:item.name,kind:'调整',note:`${was?.role} → ${item.role}`}]:[];
  });
  if(range!==undefined&&!changes.some(item=>item.id==='workmanagement'&&item.kind==='取消'))changes.push({id:'range',name:changes.some(item=>item.id==='workmanagement')?'团队工作的管理范围':'团队工作',kind:'调整',note:range});
  const moved=new Set(changes.map(item=>item.id==='range'?'workmanagement':item.id));
  return {changes,kept:after.filter(item=>item.on&&!moved.has(item.id)).map(item=>item.role?`${item.name}（${item.role}）`:item.name)};
}
export type AccessNoticeText={title:string;text:string};
/** 按这次的改动先写一份通知，管理员可以再改。 */
export function noticeFor(changes:AccessChange[]):AccessNoticeText {
  const lines=(['新增','调整','取消'] as const).flatMap(kind=>{const names=changes.filter(item=>item.kind===kind).map(item=>item.note?`${item.name}（${item.note}）`:item.name);return names.length?[`${kind}：${names.join('、')}`]:[];});
  return {title:'你的权限有更新',text:[lines.length?'管理员调整了你在「搭子」中的权限。':'管理员更新了你在「搭子」中的权限设置。',...lines,'全部权限可在「我的账号」中查看。'].join('\n')};
}

export type RoleTable={title:string;roles:string[];/** 数字是能做的最低一级；写 1 和 0 的按级别逐个对应 */rows:[string,number|string][];note?:string};
export const ROLE_TABLES:Record<'knowledge'|'airesults'|'workmanagement',RoleTable>={
  knowledge:{title:'第二大脑',roles:['查看','编辑','管理'],rows:[['使用和修改个人知识',2],['查看公司知识',2],['查看本部门和所在中心的知识',2],['修改所负责部门、中心的知识',3],['查看和修改全部知识',4]],note:'知识由 AI 从聊天中整理。系统管理员均可使用。'},
  airesults:{title:'AI成果共享',roles:['提报','评审','管理'],rows:[['查看获奖案例',2],['提报、修改、撤回自己的',2],['查看全部提报、得分和评语',3],['导出表格、打包附件',3],['提醒提报、查看各部门情况',3],['评审、标记推荐',3],['公布评审结果',4],['设置期次、安排共享会',4]],note:'提报、修改和撤回仅在征集期内开放。'},
  workmanagement:{title:'团队工作',roles:Object.values(WORK_ROLE_LABELS),rows:[['查看自己的任务',2],['查看下属的任务',3],['查看全公司的任务',4],['新建和编辑任务',2],['编辑下属的任务',3],['指派负责人',3],['提交验收',2],['通过、退回',3],['查看每周总结',2],['编辑每周总结','010']],note:'自己负责或新建的任务由上一级验收。高层修改他人任务需填写原因。系统管理员同样按此处选择的级别。'},
};

/** 改一个开关或级别。技能和连接器都要先有插件，连接器又要先有总开关：开的时候一起补上，关掉最后一个时一起收回。 */
export function setAccess(levels:Levels,scope:AccessScope,level:AccessLevel|null):Levels {
  const next={...levels},put=(id:AccessScope,value:AccessLevel|null)=>{if(value===null)delete next[id];else next[id]=value;};
  if(!['skills','crm','mes'].includes(scope)){put(scope,level);return next;}
  const connector=scope!=='skills';
  if(level!==null){
    // 上级本来关着，下面留着的开关不算数，别因为补上级又悄悄打开
    if(!next.plugins){put('skills',null);put('mcp',null);}
    if(connector&&!next.mcp){put('crm',null);put('mes',null);put('mcp',2);}
    put('plugins',2);put(scope,level);
  } else {
    put(scope,null);
    if(connector&&!next.crm&&!next.mes)put('mcp',null);
    if(!next.skills&&!next.mcp)put('plugins',null);
  }
  return next;
}
export const hasAccess=(levels:Levels,scope:AccessScope)=>!!levels[scope]&&(!['skills','crm','mes'].includes(scope)||!!levels.plugins&&(scope==='skills'||!!levels.mcp));

export function departmentPath(departments:OrganizationDepartment[],id:string|null|undefined):string {
  const names:string[]=[],seen=new Set<string>();
  while(id&&!seen.has(id)){seen.add(id);const found=departments.find(item=>item.id===id);if(!found)break;names.unshift(found.name);id=found.parent_id;}
  return names.join(' / ');
}
export function subtree(departments:OrganizationDepartment[],id:string):Set<string> {
  const result=new Set([id]);
  for(const current of result)departments.filter(item=>item.parent_id===current).forEach(item=>result.add(item.id));
  return result;
}

const namesOf=(duties:WorkDuties,ids:string[])=>ids.map(id=>duties.departments.find(item=>item.id===id)?.name).filter(Boolean).join('、');
/** 团队工作管到哪里：手动选的，或者按通讯录认出来的。 */
export function workRange(level:AccessLevel,duties:WorkDuties|null,userId:string,choice:WorkDutyChoice):string {
  if(level===2)return '仅查看自己的任务';
  const own=duties?.people[userId];
  if(!duties||!own)return '';
  const picked=choice.departments.length>0||level===3&&choice.members.length>0,source=picked?'':'，按通讯录';
  const ids=choice.departments.length?choice.departments:level===4?own.range:own.leads;
  if(level===4)return ids.length?`查看${namesOf(duties,ids)}${source}`:'查看全公司，可指派和验收';
  const team=choice.members.length?choice.members:own.followers,below=duties.departments.some(item=>item.parent_id&&ids.includes(item.parent_id));
  const inside=(id:string|null):boolean=>!!id&&(ids.includes(id)||inside(duties.departments.find(item=>item.id===id)?.parent_id??null));
  // 管着自己整个部门的，下级本来就在里面，不用再说一遍
  const parts=[ids.length?namesOf(duties,ids)+(below?'及下级部门':''):'',team.length&&!inside(own.department)?`${team.length} 位组员`:''].filter(Boolean);
  return parts.length?`管理${parts.join('、')}${source}`:'通讯录中无管理范围';
}
