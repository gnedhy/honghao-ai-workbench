import {fitNick} from './greet';

/** 拼音还没选字时先不截，选完再截，不然打不全。 */
export function NickInput({value,placeholder,onChange,onBlur}:{value:string;placeholder:string;onChange:(value:string)=>void;onBlur?:()=>void}){
  return <input className="text-input" value={value} autoComplete="off" placeholder={placeholder} aria-label="怎么称呼你，最多 4 个字"
    onChange={event=>onChange((event.nativeEvent as InputEvent).isComposing?event.target.value:fitNick(event.target.value))}
    onCompositionEnd={event=>onChange(fitNick(event.currentTarget.value))} onBlur={onBlur}/>;
}
