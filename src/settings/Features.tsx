import {useRef,useState} from 'react';
import {updateAdminModuleSetting,updateAdminWorkbenchSetting} from '../api';
import {useSheetMode} from '../components/sheet';
import type {AdminModuleSettings,ModuleId,ModuleMode,WorkbenchId} from '../types';
import {workbenchLabels,workbenchSettings} from '../workbenchRegistry';
import {FeatureArt} from './featureArt';
import {Sure,Tools} from './frame';
import {say,sayBad} from './stack';
import {Toggle,useGuard,useStack} from './ui';
import './features.css';

type SettingId=ModuleId|WorkbenchId;
type Item={id:SettingId;can_change?:boolean;current_mode:ModuleMode;pending_mode:ModuleMode};
const NAMES:Partial<Record<SettingId,string>>={chat:'聊天',tasks:'AI工作',plugins:'插件',skills:'技能',mcp:'连接器',library:'文件和成果',knowledge:'第二大脑',...workbenchLabels};
const NOTES:Partial<Record<SettingId,string>>={chat:'与 AI 对话',tasks:'交给 AI 的工作',skills:'按固定流程执行',mcp:'连接应用和系统',library:'上传和 AI 生成',knowledge:'公司和个人知识',airesults:'提报、评审、案例',workmanagement:'任务、项目、周报'};
const LATER='之后可重新开启。';
// 和后端 effective_module_mode 一致：聊天关掉时，插件和文件也一起停用
const CLOSING:Partial<Record<SettingId|'shelf',string>>={
  chat:`重启后所有人将无法使用聊天。AI工作、插件、资料库的文件和成果会同时停用，已有内容保留，${LATER}`,
  tasks:`重启后所有人将无法使用 AI工作，普通聊天不受影响。已有内容保留，${LATER}`,
  plugins:`重启后所有人将无法使用。技能、连接器会同时停用，各自的开关设置保留，${LATER}`,
  skills:`重启后所有人将无法使用技能。已有技能和每个人的设置保留，${LATER}`,
  mcp:`重启后所有人将无法使用连接器。每个人的设置保留，${LATER}`,
  shelf:`重启后所有人将无法使用。文件和成果、第二大脑会同时停用，已有内容保留，${LATER}`,
};
const PLUGINS:SettingId[]=['skills','mcp'],SHELF:SettingId[]=['library','knowledge'];

/** 功能开关：先写进待生效的设置，服务重启后才真的开关。 */
export function Features({settings,onChange}:{settings:AdminModuleSettings;onChange:(change:(current:AdminModuleSettings)=>AdminModuleSettings)=>void}) {
  const {busy,setBusy}=useStack(),phone=useSheetMode();
  // 正式环境里要打开的先记在这里，确认以后才保存
  const [chosen,setChosen]=useState<SettingId[]>([]),[closing,setClosing]=useState<{name:string;note:string;ids:SettingId[]}|null>(null),working=useRef(false);
  useGuard({dirty:chosen.length>0,busy,discard:()=>setChosen([]),text:'尚未确认开启的功能不会保存。'});
  const all=[...settings.modules,...settings.workbenches] as Item[],find=(id:SettingId)=>all.find(item=>item.id===id),pending=(id:SettingId)=>find(id)?.pending_mode??'off';
  const waiting=all.filter(item=>item.current_mode!==item.pending_mode&&item.can_change!==false),isOn=(id:SettingId)=>chosen.includes(id)||pending(id)!=='off',plugins=isOn('plugins');
  const save=async(changes:{id:SettingId;mode:ModuleMode}[],done:string)=>{
    if(working.current||!changes.length)return;
    working.current=true;setBusy(true);let saved=0;
    try{
      for(const {id,mode} of changes){
        const confirmed=mode!=='off';
        if(id in workbenchLabels){const next=await updateAdminWorkbenchSetting(id as WorkbenchId,mode,confirmed);onChange(current=>({...current,workbenches:current.workbenches.map(item=>item.id===id?next:item)}));}
        else{const next=await updateAdminModuleSetting(id as ModuleId,mode,confirmed);onChange(current=>({...current,modules:current.modules.map(item=>item.id===id?next:item)}));}
        saved++;setChosen(current=>current.filter(item=>item!==id&&!(mode==='off'&&id==='plugins'&&PLUGINS.includes(item))));
      }
      say(done);
    }catch{sayBad(saved?`已保存 ${saved} 项，其余 ${changes.length-saved} 项未保存，请重试`:'设置未保存，请重试');}
    finally{working.current=false;setBusy(false);}
  };
  const drop=(ids:SettingId[])=>setChosen(current=>current.filter(row=>!ids.includes(row)&&!(ids.includes('plugins')&&PLUGINS.includes(row))));
  /** 一项或一组一起开、一起关 */
  const turn=(name:string,ids:SettingId[],on:boolean,note:string)=>{
    if(busy)return;
    if(!on){
      drop(ids);
      const saved=ids.filter(id=>pending(id)!=='off');if(!saved.length)return;
      // 现在就没开的，只是撤回还没生效的，不用确认
      if(saved.every(id=>find(id)?.current_mode==='off'))void save(saved.map(id=>({id,mode:'off'})),'已撤回');
      else setClosing({name,note,ids:saved});
      return;
    }
    const off=ids.filter(id=>!isOn(id)),back=off.filter(id=>find(id)?.current_mode!=='off'),fresh=off.filter(id=>find(id)?.current_mode==='off');
    // 正在用着、只是等重启后才关的，再打开就是撤回，不用确认
    if(settings.environment==='production'&&fresh.length)setChosen(current=>[...current,...fresh]);
    const now=[...back.map(id=>({id,mode:find(id)!.current_mode})),...(settings.environment==='production'?[]:fresh.map(id=>({id,mode:'active' as ModuleMode})))];
    void save(now,fresh.length?'已保存，重启后开启':'已撤回');
  };
  const state=(id:SettingId):[string,boolean]=>{
    const item=find(id);if(!item)return ['',false];
    if(chosen.includes(id))return ['待确认',true];
    if(PLUGINS.includes(id)&&!plugins)return find('plugins')?.current_mode!=='off'?['随插件关闭',true]:['需先开启插件',false];
    if(item.current_mode!==item.pending_mode)return [`重启后${item.pending_mode==='off'?'关闭':'开启'}`,true];
    return [item.pending_mode==='prototype'?'试用版':NOTES[id]??'',false];
  };
  const tile=(id:SettingId)=>{
    const item=find(id);if(!item)return null;
    const under=PLUGINS.includes(id)&&!plugins,[text,warn]=state(id),name=NAMES[id]??id;
    return <div key={id} className="fe-item" data-off={!isOn(id)||under||undefined}><div className="fe-art" aria-hidden="true"><FeatureArt id={id}/></div><div><p>{name}<small data-warn={warn||undefined}>{text}</small></p><Toggle label={name} on={isOn(id)} disabled={!item.can_change||under} busy={busy} onChange={()=>turn(name,[id],!isOn(id),CLOSING[id]??`重启后所有人将无法使用${name}。已有内容保留，${LATER}`)}/></div></div>;
  };
  const shelf=SHELF.filter(id=>find(id)?.can_change),opened=shelf.filter(isOn).length,shelfWaiting=shelf.length>0&&shelf.every(id=>!isOn(id)&&find(id)?.current_mode!=='off');
  const group=(title:string,ids:SettingId[],master?:{on:boolean;can:boolean;text:string;warn?:boolean;turn:()=>void})=>{const shown=ids.filter(find);return shown.length>0&&<section className="sx-card fe-group" aria-label={title} data-wide={shown.length>2||undefined}><header><h3>{title}</h3>{master?.text&&<small data-warn={master.warn||undefined}>{master.text}</small>}{master&&<Toggle label={`${title}总开关`} on={master.on} disabled={!master.can} busy={busy} onChange={master.turn}/>}</header><div>{shown.map(tile)}</div></section>;};
  const plug=find('plugins'),[plugText,plugWarn]=plug&&(chosen.includes('plugins')||plug.current_mode!==plug.pending_mode)?state('plugins'):['',false];
  return <div className="sx-page sx-page--fill fe" data-bar={chosen.length>0||waiting.length>0||undefined}>
    {phone?<small className="fe-sub">影响所有人，重启后生效</small>:<Tools><small>影响所有人，重启后生效</small></Tools>}
    <div className="fe-groups">
      {group('AI',['chat','tasks'])}
      {group('插件',['skills','mcp'],plug&&{on:plugins,can:!!plug.can_change,text:plugText,warn:plugWarn,turn:()=>turn('插件',['plugins'],!plugins,CLOSING.plugins!)})}
      {group('资料库',SHELF,{on:shelf.length>0&&opened===shelf.length,can:shelf.length>0,text:shelfWaiting?'重启后关闭':opened>0&&opened<shelf.length?`已开启 ${opened} 项`:'',warn:shelfWaiting,turn:()=>turn('资料库',shelf,opened<shelf.length,CLOSING.shelf!)})}
      {group('应用',workbenchSettings.map(item=>item.id))}
    </div>
    {(chosen.length>0||waiting.length>0)&&<footer className="sx-bar"><span>{chosen.length?`${chosen.length} 项待开启${phone?'':'，重启后有权限的人可使用'}`:`${waiting.length} 项待重启生效${!phone&&waiting.every(item=>item.pending_mode==='off')?'，目前仍可使用':''}`}</span>
      {chosen.length?<><button type="button" className="sx-btn" disabled={busy} onClick={()=>setChosen([])}>取消</button><button type="button" className="sx-btn is-main" disabled={busy} onClick={()=>void save(chosen.map(id=>({id,mode:'active'})),'已保存，重启后开启')}>{busy?'正在保存':'确认开启'}</button></>
      :<button type="button" className="sx-btn" disabled={busy} onClick={()=>void save(waiting.map(item=>({id:item.id,mode:item.current_mode})),'已撤回')}>撤回</button>}</footer>}
    {closing&&<Sure title={`关闭「${closing.name}」？`} note={closing.note} yes="关闭" busy={busy} onClose={()=>setClosing(null)} onYes={()=>void save(closing.ids.map(id=>({id,mode:'off'})),'已保存，重启后关闭').then(()=>setClosing(null))}/>}
  </div>;
}
