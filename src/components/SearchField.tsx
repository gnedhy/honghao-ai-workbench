import {Search} from 'lucide-react';
import type {ComponentPropsWithRef} from 'react';

type SearchFieldProps = Omit<ComponentPropsWithRef<'input'>,'onChange'> & {
  label:string;
  onValue:(value:string)=>void;
};

export function SearchField({label,onValue,className='',placeholder=label,...input}:SearchFieldProps) {
  return <label className={`search-field ${className}`}>
    <Search size={16} strokeWidth={1.75} aria-hidden="true"/>
    <input {...input} aria-label={label} placeholder={placeholder} onChange={event=>onValue(event.target.value)}/>
  </label>;
}
