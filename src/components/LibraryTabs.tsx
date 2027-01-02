import {Brain,FileText,MadeFile} from '../icons';
import {PageTabs} from './PageTabs';
import {useLibraryNav,type LibraryView} from './libraryNav';

const labels:Record<LibraryView,string>={knowledge:'第二大脑',original:'文件',artifact:'成果'};

export function LibraryTabs(){
  const nav=useLibraryNav();
  if(!nav)return null;
  const items=([...(nav.files?['original','artifact']:[]),...(nav.knowledge?['knowledge']:[])] as LibraryView[]).map(id=>({id,label:labels[id]}));
  return items.length<2?null:<PageTabs label="资料库分类" value={nav.view} items={items} onChange={nav.go}/>;
}

/** 侧栏悬停时，资料库里每一块前面的图标 */
export function LibraryPartIcon({view}:{view:LibraryView}) {
  return view==='original'?<FileText size={20}/>:view==='artifact'?<MadeFile size={20}/>:<Brain size={20}/>;
}
