import {Search} from 'lucide-react';
import type {ComponentPropsWithRef} from 'react';

type SearchFieldProps = Omit<ComponentPropsWithRef<'input'>,'onChange'> & {
  label:string;
  onValue:(value:string)=>void;
  iconSize?:number;
};

export function SearchField({label,onValue,iconSize=16,className='',placeholder=label,...input}:SearchFieldProps) {
  return <label className={`search-field ${className}`}>
    <Search size={iconSize} aria-hidden="true"/>
    <input {...input} aria-label={label} placeholder={placeholder} onChange={event=>onValue(event.target.value)}/>
  </label>;
}
