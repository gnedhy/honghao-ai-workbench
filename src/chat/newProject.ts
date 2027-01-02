import {MAKE_PROJECT} from '../workbenches/projectAsk';

/** 「新建一个项目：展厅改造，下周五结束」里，项目那几个字后面的话；不是要新建项目返回 null。「开个项目会」不算。 */
const newProject=(text:string)=>text.trim().match(/^(?:请|麻烦|帮我|给我|我[要想])*(?:新建|新开|新增|创建|建|开|立)(?:一?个)?新?(?:团队|我的)?项目(?:$|[，,：:\s]+|(?=[「『“叫]|名))(.*)$/s)?.[1]??null;
/** 是要新建项目，并且团队工作接住了 */
export const makeProject=(text:string)=>{const said=newProject(text);return said!==null&&!window.dispatchEvent(new CustomEvent<string>(MAKE_PROJECT,{detail:said,cancelable:true}));};
