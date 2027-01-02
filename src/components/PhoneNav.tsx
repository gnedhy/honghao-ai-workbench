import {NavIcon,type NavIconName} from './NavIcon';
import './phoneNav.css';

/** 主导航的一项。侧栏和手机底部导航用同一份，由 App 按权限算好。 */
export type NavItem={id:NavIconName;label:string;active:boolean;go:()=>void};

/** 手机底部导航：只放图标，名字给读屏。插件在主页的「+」里，不占这里的位置，打开时主页亮着。 */
export function PhoneNav({items}:{items:NavItem[]}) {
  const shown=items.filter(item=>item.id!=='plugins'),inside=items.some(item=>item.id==='plugins'&&item.active),on=(item:NavItem)=>item.active||inside&&item.id==='home',at=shown.findIndex(on);
  if(shown.length<2)return null;
  return <nav className="phone-nav" data-many={shown.length>4||undefined} aria-label="主导航"><div>
    {at>=0&&<i className="phone-nav__thumb" style={{translate:`calc(${at} * var(--phone-nav-step)) 0`}} aria-hidden="true"/>}
    {shown.map(item=><button key={item.id} type="button" aria-label={item.label} aria-current={item.active?'page':on(item)?'true':undefined} onClick={item.go}>
      <NavIcon name={item.id} active={on(item)}/></button>)}
  </div></nav>;
}
