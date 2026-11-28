const glyphs=new URL('../chat/library-icons.svg?no-inline',import.meta.url).href;
export function LibraryIcon({name='folder',size}:{name?:string;size?:number}){
  return <svg aria-hidden="true" width={size??58} height={size??52}><use href={glyphs+'#'+name}/></svg>;
}

export function fileGlyph(format:string){
  const type=format.toLowerCase();
  if (/^(image(?:\/.*)?|png|jpe?g|webp|gif|bmp|svg|avif|heic|heif|tiff?|ico)$/.test(type))return 'image';
  return /^(md|xlsx|csv|html|pptx|docx|pdf|txt|skill)$/.test(type)?type:'other';
}

export function ViewButtons({list,onChange,labels}:{list:boolean;onChange:(list:boolean)=>void;labels:[string,string]}) {
  return <div className="library-views" role="group" aria-label="显示方式">{labels.map((label,index)=>
    <button key={label} type="button" className="icon-button" title={label} aria-label={label} aria-pressed={list===Boolean(index)} onClick={()=>onChange(Boolean(index))}>
      <LibraryIcon name={index?'list':'tiles'} size={17}/>
    </button>)}</div>;
}
