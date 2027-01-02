import {onDemand} from './onDemand';
import {retry} from '../chat/retry';

export type {UiFontSize} from '../settings/General';
/** 设置打开时才下载。 */
export const SettingsDialog=onDemand(()=>retry(()=>import('../settings/SettingsWindow')).then(page=>page.default));
