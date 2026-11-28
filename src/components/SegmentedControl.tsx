import type {KeyboardEvent,ReactNode} from 'react';
type SegmentedControlProps<T extends string> = {
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
  renderOption?: (option:T)=>ReactNode;
  idPrefix?:string;
};

export function navigateTabs(event:KeyboardEvent<HTMLElement>) {
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const tabs=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'));
  const index=tabs.indexOf(event.target as HTMLButtonElement);
  if(index<0)return;
  event.preventDefault();
  const count=tabs.length;
  const next=event.key==='Home'?0:event.key==='End'?count-1:(index+(event.key==='ArrowRight'?1:-1)+count)%count;
  tabs[next].focus({preventScroll:true});
  if(next!==index)tabs[next].click();
}

export function SegmentedControl<T extends string>({ value, options, onChange, label, renderOption, idPrefix, disabled=false }: SegmentedControlProps<T>) {
  const activeIndex = options.indexOf(value);
  const count = options.length;

  return (
    <div className="segmented-control" role="tablist" onKeyDown={navigateTabs} aria-label={label} data-active-index={activeIndex} style={{gridTemplateColumns:`repeat(${count}, minmax(0, 1fr))`}}>
      <span className="segmented-control__indicator" aria-hidden="true" style={{width:`calc((100% - ${6+2*(count-1)}px) / ${count})`,transform:`translateX(calc(${activeIndex*100}% + ${activeIndex*2}px))`}}/>
      {options.map((option) => (
        <button
          className={option === value ? "segmented-control__item is-active" : "segmented-control__item"}
          key={option}
          type="button"
          role="tab"
          disabled={disabled}
          id={idPrefix&&idPrefix+option+'-tab'} aria-controls={idPrefix&&idPrefix+option}
          tabIndex={option===value?0:-1}
          aria-selected={option === value}
          onClick={() => onChange(option)}
        >
          {renderOption?renderOption(option):option}
        </button>
      ))}
    </div>
  );
}
