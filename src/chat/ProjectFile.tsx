import FilePreview,{useFileActions} from './FilePreview';
import type {FileVersion} from './fileVersions';

/** 项目页里点开一份资料：和资料库同一个预览 */
export default function ProjectFile({file,owner,onLost,onUse,onClose}:{file:FileVersion;owner:string;onLost:(error:unknown)=>boolean;onUse:(files:FileVersion[])=>void;onClose:()=>void}) {
  const actions=useFileActions(owner,onLost);
  return <FilePreview file={file} owner={owner} actions={actions} onAccessLost={onLost} onUse={()=>{onClose();onUse([file]);}} onClose={onClose}/>;
}
