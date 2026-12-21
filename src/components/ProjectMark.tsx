import {BookOpen,BriefcaseBusiness,Calculator,CalendarDays,ChartNoAxesCombined,CodeXml,Database,Factory,FileText,FlaskConical,Folder,Globe,GraduationCap,HeartPulse,Leaf,Lightbulb,Mail,Megaphone,MessageSquare,Package,Palette,Rocket,Scale,Shield,ShoppingCart,Star,Target,Truck,Users,Wallet,Wrench,Zap} from 'lucide-react';
import type {ProjectColor,ProjectIcon} from '../types';

// 项目图标统一用 lucide 线性图标、同一笔画粗细；键值是用户保存的数据，只增不改。顺序即选择面板里的顺序，16 个一页
export const projectIcons={
  folder:{label:'文件夹',Icon:Folder},
  briefcase:{label:'公文包',Icon:BriefcaseBusiness},
  flask:{label:'研发',Icon:FlaskConical},
  chart:{label:'图表',Icon:ChartNoAxesCombined},
  code:{label:'代码',Icon:CodeXml},
  book:{label:'书本',Icon:BookOpen},
  lightbulb:{label:'灵感',Icon:Lightbulb},
  palette:{label:'创意',Icon:Palette},
  users:{label:'团队',Icon:Users},
  target:{label:'目标',Icon:Target},
  rocket:{label:'启动',Icon:Rocket},
  megaphone:{label:'宣传',Icon:Megaphone},
  cart:{label:'销售',Icon:ShoppingCart},
  package:{label:'产品',Icon:Package},
  factory:{label:'生产',Icon:Factory},
  truck:{label:'物流',Icon:Truck},
  wrench:{label:'维修',Icon:Wrench},
  shield:{label:'安全',Icon:Shield},
  graduation:{label:'培训',Icon:GraduationCap},
  calendar:{label:'日程',Icon:CalendarDays},
  mail:{label:'邮件',Icon:Mail},
  message:{label:'沟通',Icon:MessageSquare},
  database:{label:'数据',Icon:Database},
  file:{label:'文档',Icon:FileText},
  calculator:{label:'财务',Icon:Calculator},
  wallet:{label:'费用',Icon:Wallet},
  scale:{label:'法务',Icon:Scale},
  heart:{label:'健康',Icon:HeartPulse},
  globe:{label:'海外',Icon:Globe},
  leaf:{label:'环保',Icon:Leaf},
  star:{label:'重点',Icon:Star},
  zap:{label:'效率',Icon:Zap}} as const;
export const projectColors:Record<ProjectColor,string>={blue:'蓝色',green:'绿色',amber:'琥珀色',violet:'紫色',rose:'玫红',slate:'灰色'};

export function ProjectMark({icon='folder',color='blue',size=14}: {icon?:ProjectIcon;color?:ProjectColor;size?:number}) {
  const Icon=projectIcons[icon]?.Icon??Folder;
  return <span className={`project-mark project-mark--${color}`} aria-hidden="true"><Icon size={size} strokeWidth={1.75}/></span>;
}
