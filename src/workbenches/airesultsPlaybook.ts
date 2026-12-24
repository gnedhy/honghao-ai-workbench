// 成果详情「实现思路／怎么借鉴」：内容随评审结果保存在后端，这里只负责把节点写法变成界面结构。
// 依据：提报原文、使用方法、评审「怎么做／可迁移」意见与核实情况；迁移场景是按评审迁移方向举的例子，正式上线由提报人或评审确认。
// 节点写法 '环节|关键动作|简短描述|本成果在对照表里的值|图标'，开头加 ! 表示人工环节；图标可省，省了按环节名配；场景写法 [场景名, ...每个环节迁移后的值]，空串表示不变。
import {Database,FileSpreadsheet,FileText,UserCheck,Puzzle,Bell,Search,Scale,Send,LayoutDashboard,Bot,BookOpen,Calculator,Image,Filter,ListChecks,FolderOpen,Mic,GitCompareArrows,Archive,Split,Tags,Link2,CalendarPlus,TrendingUp,Globe,Stamp,PenLine,Share2,Lock,Wand2,Clock,Droplets,FlaskConical,CalendarCheck,ClipboardCheck,Handshake,Megaphone,Package,Presentation,ReceiptText,RefreshCw,ScanSearch,SquareKanban,Trophy,Users,type LucideIcon} from 'lucide-react';

import type {AirPlaybook} from './airesultsData';

export type PbNode={icon:LucideIcon;step:string;title:string;tag:string;cur:string;human?:boolean};
export type Playbook={summary:string;nodes:PbNode[];pattern:string;scenes:{name:string;cells:string[]}[];watch:string};

const ICON:Record<string,LucideIcon>={
 取数:Database,输入:FileSpreadsheet,采集:Database,素材:BookOpen,归集:FolderOpen,数据化:Database,入库:FolderOpen,整理:FileSpreadsheet,录音:Mic,建项目:ListChecks,录入:PenLine,筛选:Filter,查空项:Search,查空:Search,
 比对:GitCompareArrows,核对:Scale,匹配:Link2,对齐:Scale,比较:Scale,校正:GitCompareArrows,找证据:Search,找标准:BookOpen,判定:Bot,检查:ListChecks,计算:Calculator,测算:Calculator,核算:Calculator,建模:TrendingUp,预测:TrendingUp,规则:Puzzle,定口径:Calculator,选渠道:Split,标准化:Tags,拆链:Split,关联:Link2,倒推:GitCompareArrows,分配:Split,分组:Split,分类:Tags,拆分:Split,拆页:Split,提取:Wand2,提炼:Wand2,映射:Link2,补齐:FolderOpen,抓取:Globe,扩展:Globe,采价:Globe,取件:FolderOpen,
 推送:Send,提醒:Bell,催填:Bell,分派:Send,兜底:Send,同步:Share2,加列:CalendarPlus,授权:Lock,发布:Share2,传播:Share2,转人工:Send,
 生成:FileText,出单:FileText,套模板:FileText,成文:FileText,出表:FileText,导出:FileText,日报:FileText,周报:FileText,月报:FileText,成图:Image,报告:FileText,清单:ListChecks,查缺:ListChecks,命名:Tags,盖章:Stamp,回写:PenLine,批量:FileText,外贸:Globe,建议:Bot,问答:Bot,回答:Bot,待办:ListChecks,建库:BookOpen,
 归档:Archive,留档:Archive,存档:Archive,汇总:LayoutDashboard,看板:LayoutDashboard,展示:LayoutDashboard,呈现:LayoutDashboard,查询:Search,回查:Search,查看:LayoutDashboard,
};
/** 可以选的图标，按用途分组；名称和中文名要和 api/airesults_review.py 的 ICONS 一致，AI 也从这里面选。 */
export const ICON_GROUPS:[string,[string,string,LucideIcon][]][]=[
 ['资料',[['FileText','文档',FileText],['FileSpreadsheet','表格',FileSpreadsheet],['Database','数据',Database],['FolderOpen','文件夹',FolderOpen],['BookOpen','资料',BookOpen],['Archive','归档',Archive],['Image','图片',Image],['Mic','录音',Mic],['ReceiptText','票据',ReceiptText],['Package','物料',Package],['Droplets','液体',Droplets]]],
 ['处理',[['Search','查找',Search],['ScanSearch','识别',ScanSearch],['Filter','筛选',Filter],['Scale','核对',Scale],['GitCompareArrows','比对',GitCompareArrows],['Calculator','计算',Calculator],['Split','拆分',Split],['Link2','关联',Link2],['Tags','分类',Tags],['ListChecks','清单',ListChecks],['ClipboardCheck','检验',ClipboardCheck],['Wand2','提炼',Wand2],['PenLine','填写',PenLine],['Bot','AI 处理',Bot],['RefreshCw','更新',RefreshCw],['FlaskConical','试验',FlaskConical],['Puzzle','通用',Puzzle]]],
 ['协作',[['Send','发送',Send],['Bell','提醒',Bell],['Megaphone','通知',Megaphone],['Share2','共享',Share2],['UserCheck','人工确认',UserCheck],['Users','团队',Users],['Handshake','合作',Handshake],['Stamp','审批',Stamp],['Lock','权限',Lock],['Globe','网站',Globe]]],
 ['展示',[['LayoutDashboard','看板',LayoutDashboard],['SquareKanban','任务板',SquareKanban],['TrendingUp','趋势',TrendingUp],['CalendarCheck','日程',CalendarCheck],['CalendarPlus','排期',CalendarPlus],['Clock','时间',Clock],['Presentation','演示',Presentation],['Trophy','成果',Trophy]]],
];
export const ICON_BY_NAME:Record<string,LucideIcon>=Object.fromEntries(ICON_GROUPS.flatMap(([,icons])=>icons.map(([name,,icon])=>[name,icon])));
/** 一个步骤的图标：选过的用选的，没选按环节名配，人工步骤用「人工确认」。 */
export const stepIcon=(step:string,human:boolean,icon=''):LucideIcon=>ICON_BY_NAME[icon]??(human?UserCheck:ICON[step]??Puzzle);
const node=(s:string):PbNode=>{const human=s.startsWith('!');const [step,title,tag,cur,icon]=(human?s.slice(1):s).split('|');return {icon:stepIcon(step,human,icon),step,title,tag,cur:cur||title,human};};
/** 把随评审结果保存的整理内容变成界面用的结构；没有节点时返回空。 */
export const toPlaybook=(raw:AirPlaybook|null|undefined):Playbook|null=>raw?.nodes?.length?{summary:raw.summary??'',nodes:raw.nodes.map(node),pattern:raw.pattern??'',scenes:(raw.scenes??[]).map(([name,...cells])=>({name,cells})),watch:raw.watch??''}:null;

