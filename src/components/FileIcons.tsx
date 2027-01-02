const glyphs=new URL('../chat/library-icons.svg?no-inline',import.meta.url).href;
export function LibraryIcon({name='folder',size}:{name?:string;size?:number}){
  return <svg aria-hidden="true" width={size??58} height={size??52}><use href={glyphs+'#'+name}/></svg>;
}

export function fileGlyph(format:string){
  const type=format.toLowerCase();
  if (/^(image(?:\/.*)?|png|jpe?g|webp|gif|bmp|svg|avif|heic|heif|tiff?|ico)$/.test(type))return 'image';
  return /^(md|xlsx|csv|html|pptx|docx|pdf|txt|skill)$/.test(type)?type:'other';
}

