import type {ComponentProps} from 'react';
import {ChevronDown,MoreHorizontal} from '../icons';
import {WorkbenchOptionMenu} from './WorkbenchMenus';
import './moreMenu.css';

type Props=Omit<ComponentProps<typeof WorkbenchOptionMenu>,'value'|'display'>&{value?:string};
/** 圆形的「…」，点开是这一条能做的事。 */
export const MoreMenu=({className='',...props}:Props)=><WorkbenchOptionMenu value="" {...props} className={`more-menu ${className}`} display={<MoreHorizontal size={20}/>}/>;
/** 灰色胶囊，写着现在选的，点开换一个。 */
export const PillMenu=({className='',text,icon,...props}:Props&{text:string;icon?:React.ReactNode})=><WorkbenchOptionMenu value="" {...props} className={`pill-menu ${className}`} display={<>{icon}<b>{text}</b><ChevronDown size={16}/></>}/>;
