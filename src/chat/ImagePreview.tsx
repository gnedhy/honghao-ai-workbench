import {useLayoutEffect,useRef,useState} from 'react';
import {useExitTransition} from '../components/Interaction';

export default function ImagePreview({src,alt,onClose}:{src:string;alt:string;onClose:()=>void}) {
  const [zoom,setZoom]=useState(0);
  const [size,setSize]=useState(0);
  const [failed,setFailed]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const canvas=useRef<HTMLDivElement>(null);
  const image=useRef<HTMLImageElement>(null);
  const {closing,close}=useExitTransition(()=>{dialog.current?.close();onClose();});
  useLayoutEffect(()=>{
    const element=dialog.current!;
    const area=canvas.current!;
    element.showModal();
    const wheel=(event:WheelEvent)=>{
      event.preventDefault();
      const img=image.current;
      if(!event.deltaY||!img?.naturalWidth)return;
      setZoom(Math.round(Math.max(.1,Math.min(3,img.clientWidth/img.naturalWidth*Math.exp(-Math.sign(event.deltaY)*.1)))*100)/100);
    };
    area.addEventListener('wheel',wheel,{passive:false});
    return ()=>{area.removeEventListener('wheel',wheel);element.close();};
  },[]);
  return <dialog ref={dialog} aria-label="图片预览" onCancel={event=>{event.preventDefault();close();}} data-closing={closing} className="reply-image-preview" onClick={event=>{if(!(event.target as HTMLElement).closest('img,button,select,option'))close();}}>
    <button className="icon-button" type="button" aria-label="关闭图片预览" disabled={closing} onClick={close} style={{position:'absolute',right:8,top:8,width:44,height:44}}>×</button>
    <div style={{display:'flex',justifyContent:'center',alignItems:'center',gap:8,padding:12,paddingRight:48}} role="toolbar" aria-label="图片缩放">
      <select className="secondary-button" aria-label="图片缩放比例" disabled={closing} value={zoom} onChange={event=>setZoom(Number(event.target.value))}>
        {![0,.5,1,1.5,2,3].includes(zoom)&&<option value={zoom}>{Math.round(zoom*100)}%</option>}
        {[0,.5,1,1.5,2,3].map(value=><option key={value} value={value}>{value?`${value*100}%`:'适应窗口'}</option>)}
      </select>
    </div>
    <div ref={canvas} inert={closing} style={{flex:1,minHeight:0,overflow:'auto',display:'flex',padding:16}} role="region" aria-label="图片，滚轮缩放，放大后可滚动查看" tabIndex={0}>
      {failed?<p role="status">图片加载失败，请关闭后重试。</p>:<img ref={image} src={src} alt={alt} referrerPolicy="no-referrer" onError={()=>setFailed(true)} onLoad={event=>setSize(event.currentTarget.naturalWidth)} style={{flex:'none',margin:'auto',objectFit:'contain',maxWidth:zoom?'none':'100%',maxHeight:zoom?'none':'100%',...(zoom&&size?{width:size*zoom,height:'auto'}:{})}}/>}
    </div>
  </dialog>;
}
