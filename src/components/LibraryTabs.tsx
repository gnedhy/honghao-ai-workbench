import {createContext,useContext} from 'react';
import {SegmentedControl} from './SegmentedControl';

/** 资料库的三个页签：原始文件和生成成果来自 library 模块，知识来自 knowledge 模块（目前为演示页面，排在最后）。 */
export type LibraryView='knowledge'|'original'|'artifact';
export type LibraryNavigation={
  view:LibraryView;
  knowledge:boolean;
  files:boolean;
  query:string;
  setQuery:(query:string)=>void;
  go:(view:LibraryView)=>void;
};
export const LibraryNav=createContext<LibraryNavigation|null>(null);
export const useLibraryNav=()=>useContext(LibraryNav);

const labels:Record<LibraryView,string>={knowledge:'知识',original:'原始文件',artifact:'生成成果'};

export function LibraryTabs({idPrefix}:{idPrefix?:string}){
  const nav=useLibraryNav();
  if(!nav)return null;
  const options=[...(nav.files?['original' as const,'artifact' as const]:[]),...(nav.knowledge?['knowledge' as const]:[])];
  if(options.length<2)return null;
  return <div className="module-tabs"><SegmentedControl value={nav.view} options={options} label="资料库分类" idPrefix={idPrefix} onChange={nav.go} renderOption={view=>labels[view]}/></div>;
}
