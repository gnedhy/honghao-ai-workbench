import type {ReactNode} from 'react';
import type {Notice} from './notices';
import {APP_ICONS} from '../components/appIcons';
import type {WorkbenchId} from '../types';
import '../components/suggestIcon.css';

/** 工作台来的通知用那个工作台登记的图标，不在这里另画 */
const APP_OF:Partial<Record<Notice['kind'],WorkbenchId>>={team:'workmanagement',award:'airesults'};
const BRICK='M6 5.500h4a1 1 0 0 1 1 1V9h2V6.500a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1V9a1.500 1.500 0 0 1 1.500 1.500V17a1.500 1.500 0 0 1-1.500 1.500H5A1.500 1.500 0 0 1 3.500 17v-6.500A1.500 1.500 0 0 1 5 9V6.500a1 1 0 0 1 1-1z';
/** 其余每一类两个样子：[白底时有颜色, 黄底和菜单里的黑线条] */
const ICONS:Record<Exclude<Notice['kind'],'team'|'award'>,[ReactNode,ReactNode]>={
  update:[<path key="mark" fill="var(--ds-accent)" d={BRICK}/>,<path key="line" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" d={BRICK}/>],
  task:[<><g transform="translate(0 -0.71)"><g fill="#b78cf0"><circle cx="12" cy="3.400" r="1.800"/><path d="M11 4h2v4h-2z"/><rect x=".700" y="11.200" width="4" height="5" rx="1.500"/><rect x="19.300" y="11.200" width="4" height="5" rx="1.500"/></g><g fill="#8240db"><rect x="3" y="6.800" width="18" height="14" rx="5"/></g><g fill="none" stroke="#fff" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round"><path d="M9 12.600v2.400M15 12.600v2.400"/></g></g></>,<><g transform="translate(0 -0.36)"><g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="7.600" width="16" height="12.200" rx="4.200"/><path d="M12 7.400V4.300M9 12.300v2M15 12.300v2M1.900 12.600v2.600M22.100 12.600v2.600"/><circle cx="12" cy="3.700" r=".650" fill="currentColor"/></g></g></>], // ds-allow: 模块图标自带的颜色
  chat:[<g key="mark" className="suggest-icon" style={{color:'#10b8a0'}}><g transform="translate(0 0.94)"><path className="l" d="M10 9.200h8.200a3.400 3.400 0 0 1 3.400 3.400v3.400a3.400 3.400 0 0 1-2 3.100v2.500l-3.200-2.200h-3A3.400 3.400 0 0 1 10 16z"/><path className="d o" d="M5.800 2.800h8.800A3.400 3.400 0 0 1 18 6.200v5a3.400 3.400 0 0 1-3.400 3.400H9.300l-3.900 3v-3a3.400 3.400 0 0 1-3-3.400v-5a3.400 3.400 0 0 1 3.400-3.400z"/><path className="w" d="M6.900 8.800h.01M10.200 8.800h.01M13.500 8.800h.01"/></g></g>,<><g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><g transform="translate(0 0.39)"><path d="M7.500 4h9A3.500 3.500 0 0 1 20 7.500v6a3.500 3.500 0 0 1-3.500 3.500H12l-4.500 3.600V17A3.500 3.500 0 0 1 4 13.500v-6A3.500 3.500 0 0 1 7.500 4z"/><path d="M8.500 10.500h.01M12 10.500h.01M15.500 10.500h.01" strokeWidth="2.200"/></g></g></>], // ds-allow: 模块图标自带的颜色
};
const Shape=({children}:{children:ReactNode})=><svg viewBox="0 0 24 24" aria-hidden="true">{children}</svg>;
const pick=(kind:Notice['kind'],look:'small'|'dark'|'line')=>{const app=APP_OF[kind];return app?APP_ICONS[app][look]:<Shape>{ICONS[kind as keyof typeof ICONS][look==='small'?0:1]}</Shape>;};
export const NoticeIcon=({kind}:{kind:Notice['kind']})=><>{pick(kind,'small')}</>;
export const NoticeLineIcon=({kind}:{kind:Notice['kind']})=><>{pick(kind,'line')}</>;
/** 长条里用：平时有颜色，变黄时原地换成黑线条 */
export const NoticeDuo=({kind}:{kind:Notice['kind']})=><i className="bell__duo">{pick(kind,'dark')}<NoticeIcon kind={kind}/></i>;
/** 几条一起来 */
export const ManyIcon=()=><Shape><g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2.900" y="10.700" width="18.200" height="10.200" rx="2.800"/><path d="M4.700 10.700V9.050a2.200 2.200 0 0 1 2.200-2.200h10.200a2.200 2.200 0 0 1 2.200 2.200V10.700M6.500 6.850V5.200a2.200 2.200 0 0 1 2.200-2.200h6.600a2.200 2.200 0 0 1 2.200 2.200V6.850M7.300 15.800h5.800"/></g></Shape>;
export const ThumbIcon=()=><svg className="bell__thumb" viewBox="0 0 24 24" aria-hidden="true"><g className="zsp" strokeLinecap="round" strokeWidth="1.700"><path d="M17.800 3.200 19 1.400" stroke="#ff8a5c"/><path d="M19.600 6 21.800 5.300" stroke="#5b9dff"/><path d="M10 3 9.100 1.100" stroke="#3ec98a"/></g><g className="zhd"><rect x="2.400" y="11" width="4.200" height="10" rx="1.700" fill="#4c8dff"/><path d="M7.600 12.800c0-.9.300-1.500.9-2.200 1.400-1.500 2.200-3.300 2.500-5.400.2-1.200 1-1.900 2.100-1.900 1.500 0 2.400 1.200 2.400 2.900 0 1.100-.2 2.100-.6 3.100h3.700c1.900 0 3.100 1.500 2.700 3.300l-1.200 5.400c-.4 1.700-1.700 2.800-3.400 2.800h-5.600c-2.100 0-3.500-1.400-3.500-3.400z" fill="#ffc62e"/><circle cx="12" cy="14" r=".95" fill="#6b4300"/><circle cx="16.400" cy="14" r=".95" fill="#6b4300"/><path d="M12.900 16.300c.8.900 1.900.9 2.700 0" fill="none" stroke="#6b4300" strokeWidth="1.100" strokeLinecap="round"/></g></svg>; // ds-allow: 插画自带的颜色
