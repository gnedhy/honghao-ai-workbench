// 案例分享 PPT 预览抽屉：单独打包，点开时才加载（资料空间的预览样式也随它加载）
import {useState} from 'react';
import {Download} from 'lucide-react';
import {Drawer} from '../components/Drawer';
import {WorkbenchLoading} from '../components/WorkbenchLayout';
import '../chat/workspaceFiles.css';
import {attachmentUrl} from './airesultsData';
import type {Case} from './airesultsCommon';

type Deck=Case['decks'][number];
// 分享 PPT 在抽屉里逐页预览：PPTX、PDF 都由服务器转成逐页图片（和资料空间同一套预览），右上角可下载
export function DeckReader({c,deck,onClose}:{c:Case;deck:Deck;onClose:()=>void}){
 const [ready,setReady]=useState(false);
 const url=`${attachmentUrl(deck.id)}/preview?reader=pages`;
 return <Drawer expandable title="案例分享 PPT" label={c.name} className="file-reader air-ppt-reader" closeLabel="关闭预览" onClose={onClose}
  titleAction={<a className="icon-button" href={attachmentUrl(deck.id,true)} download={deck.filename} aria-label={'下载 '+deck.filename} title="下载"><Download size={16} strokeWidth={1.75} aria-hidden="true"/></a>}>
  <div className="file-reader-frame">
   {!ready&&<WorkbenchLoading local title="正在打开预览…"/>}
   <iframe src={url+'#embedded'} title={deck.filename} onLoad={()=>setReady(true)}/>
  </div>
 </Drawer>;
}
