/** 搜到的那几个字标出来 */
export function Marked({text,find}:{text:string;find:string}) {
  const at=find?text.toLowerCase().indexOf(find.toLowerCase()):-1;
  return at<0?<>{text}</>:<>{text.slice(0,at)}<mark>{text.slice(at,at+find.length)}</mark>{text.slice(at+find.length)}</>;
}
