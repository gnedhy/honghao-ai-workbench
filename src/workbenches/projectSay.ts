import type {WorkPerson} from '../api';
import {addDays,beijingDay,mondayOf} from './workManagementProgress';

/** 说一句改项目卡片：日期、往后推、负责人、名字。认得的才改，一样都没认出来返回 null。 */
const NUMBER:Record<string,number>={一:1,两:2,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,半:.5};
const count=(text:string)=>NUMBER[text]??Number(text);
const monthEnd=(day:string,step:number)=>{const at=Number(day.slice(0,4))*12+Number(day.slice(5,7))-1+step+1;return addDays(`${Math.floor(at/12)}-${String(at%12+1).padStart(2,'0')}-01`,-1);};
/** 这句话里说的是哪一天 */
export function dayIn(text:string,today=beijingDay(new Date())):string {
 const full=text.match(/(?:(\d{4})[年\-/.])?(\d{1,2})[月\-/.](\d{1,2})[日号]?/);
 if(full){const month=Number(full[2]),day=Number(full[3]);if(month<1||month>12||day<1||day>31)return '';
  const at=(year:number)=>`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`,year=Number(full[1]||today.slice(0,4)),real=(date:string)=>new Date(date).toISOString().slice(0,10)===date?date:'';
  return real(!full[1]&&at(year)<addDays(today,-90)?at(year+1):at(year));}
 if(/下个?月底/.test(text))return monthEnd(today,1);
 if(/月底/.test(text))return monthEnd(today,0);
 if(/年底/.test(text))return today.slice(0,4)+'-12-31';
 const week=text.match(/(下下|下|这|本)?(?:个)?(?:周|星期|礼拜)([一二三四五六日天])/);
 if(week){const step=week[1]==='下下'?2:week[1]==='下'?1:0,date=addDays(mondayOf(today),step*7+'一二三四五六日天'.indexOf(week[2])-(week[2]==='天'?1:0));return !week[1]&&date<today?addDays(date,7):date;}
 const later=text.match(/(\d+|[一两二三四五六七八九十半])个?(天|周|星期|月)[以之]?[后内]/);
 if(later)return addDays(today,Math.round(count(later[1])*(later[2]==='天'?1:later[2]==='月'?30:7)));
 return /大后天/.test(text)?addDays(today,3):/后天/.test(text)?addDays(today,2):/明天/.test(text)?addDays(today,1):/今天/.test(text)?today:'';
}
/** 第一段是名字，后面的照说一句改卡片那样认 */
export function startProject<T extends {name:string;owner:string;ownerUserId?:string;start:string;end:string}>(form:T,rest:string,people:WorkPerson[],me:{id:string;display_name:string}):T {
 const [first='',...more]=rest.replace(/([」』”])(?=[^，,。；;\n])/,'$1，').split(/[，,。；;\n]/),name=first.replace(/^(?:项目)?(?:名字|名称)?(?:叫做?|是)?[：:\s]*/,'').replace(/^[「『“]|[」』”]$/g,'').trim(),dated=!!dayIn(name)&&/结束|完成|截止|开始|做完/.test(name);
 const named={...form,name:dated?'':name.slice(0,60)},said=(dated?rest:more.join('，')).trim();
 return said?sayProject(named,said,people,me)??named:named;
}
export function sayProject<T extends {name:string;owner:string;ownerUserId?:string;start:string;end:string}>(form:T,text:string,people:WorkPerson[],me:{id:string;display_name:string}):T|null {
 const next={...form},push=text.match(/(?:推迟|往后推|往后延|延后|延期|延|推)(?:了)?(\d+|[一两二三四五六七八九十半])?个?(天|周|星期|月)/),name=text.match(/(?:名字|名称|项目名)?(?:叫做?|改成叫|改名为|名字是|名称是)[「“"]?([^，。,「」”"]+)/);
 if(push)next.end=addDays(form.end||form.start,Math.round((push[1]?count(push[1]):1)*(push[2]==='天'?1:push[2]==='月'?30:7)));
 else for(const part of text.split(/[，,。；;]|(?<=开始)/)){const day=dayIn(part);if(day)next[/开始|从/.test(part)&&!/(做完|结束|截止|完成)/.test(part)?'start':'end']=day;}
 if(name)next.name=name[1].trim().slice(0,60);
 const rest=name?text.replace(name[0],''):text,person=people.find(item=>rest.includes(item.name))??(/我(来)?负责|归我/.test(rest)?people.find(item=>item.id===me.id):undefined);
 if(person){next.owner=person.name;next.ownerUserId=person.id;}
 return (Object.keys(next) as (keyof T)[]).some(key=>next[key]!==form[key])?next:null;
}
