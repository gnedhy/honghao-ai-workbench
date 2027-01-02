import {createPortal} from 'react-dom';
import {Upload} from '../icons';
import './dropHere.css';

/** 把文件拖进来时盖住整个窗口的提示。 */
export const DropHere=({to='松开就放进来'}:{to?:string})=>createPortal(<div className="drop-here" aria-hidden="true"><Upload size={32}/>{/* ds-allow: 拖放提示的大图标，照定稿 */}<b>{to}</b></div>,document.body);
