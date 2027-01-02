import type {ReactNode} from 'react';
import type {WorkbenchId} from '../types';
import {AirIcon,AirStar} from './AirIcon';

const Shape=({children}:{children:ReactNode})=><svg viewBox="0 0 24 24" aria-hidden="true">{children}</svg>;
const TEAM=<Shape><><g transform="translate(0 -0.8)"><g fill="#8dbcff"><circle cx="16.400" cy="8.300" r="3.400"/><path d="M12.500 19.600c0-3.500 1.200-5.900 4-5.900 3 0 5.400 2.100 5.400 4.400 0 .900-.700 1.500-1.500 1.500z"/></g><g fill="#2f7bff"><circle cx="8.900" cy="7.700" r="4.300"/><path d="M1.900 18.400c0-3 3-5 7-5s7 2 7 5c0 1.300-1 2.200-2.100 2.200H4c-1.100 0-2.100-.900-2.100-2.200z"/></g></g></></Shape>; // ds-allow: 模块图标自带的颜色
const TEAM_LINE=<Shape><><g transform="translate(0 -0.76)"><g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.700"/><path d="M2.700 18.200c0-2.700 2.700-4.500 6.300-4.500s6.300 1.800 6.300 4.500c0 1-.700 1.600-1.600 1.600H4.300c-.900 0-1.600-.600-1.600-1.600zM15.400 4.700a3.500 3.500 0 0 1 0 6.600M17.900 14.200c2.100.700 3.400 2.200 3.400 4 0 .900-.600 1.500-1.400 1.500h-1.500"/></g></g></></Shape>;
/** 每个工作台的图标只登记在这里：card 应用卡片，small 通知里的小图标，dark 黄底上的黑色，line 菜单和搜索里的线条。应用、通知、搜索、菜单都从这里取；新工作台不登记，类型检查就过不了。 */
export const APP_ICONS:Record<WorkbenchId,Record<'card'|'small'|'dark'|'line',ReactNode>>={
  airesults:{card:<AirIcon/>,small:<Shape><AirStar/></Shape>,dark:<Shape><AirStar look="dark"/></Shape>,line:<Shape><AirStar look="line"/></Shape>},
  workmanagement:{card:TEAM,small:TEAM,dark:TEAM_LINE,line:TEAM_LINE},
};
