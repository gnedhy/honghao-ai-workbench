// 页面上按一下 Tab 直接到输入框。用键盘一格一格走的人走完一圈不拦，不然永远到不了页面上的按钮。
let walking=false;
window.addEventListener('pointerdown',()=>{walking=false;},true);
window.addEventListener('keydown',event=>{if(event.key==='Tab')walking=true;});
export function tabToField(event:KeyboardEvent){
  return event.key==='Tab'&&!event.shiftKey&&!walking&&document.activeElement===document.body&&!document.querySelector('dialog[open],[popover]:popover-open');
}
/** 换了页面，又从输入框开始 */
export function freshTab(){walking=false;}
