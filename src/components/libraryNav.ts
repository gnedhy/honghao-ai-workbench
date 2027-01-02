import {createContext,useContext} from 'react';

/** 资料库的三个页签：文件和成果来自 library 模块，知识来自 knowledge 模块（排在最后）。 */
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
