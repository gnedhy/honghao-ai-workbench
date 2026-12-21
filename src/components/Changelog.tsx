import {useState} from 'react';
import {ChevronDown} from 'lucide-react';

/** by 是更新人的账号编号；姓名由 /api/changelog/authors 按账号资料返回，不写进仓库。 */
export type ChangelogEntry = {date:string;label:string;updated:boolean;by?:string;items:string[][]};
export const changelogUrl = new URL('./changelog.json', import.meta.url).href;
const RECENT = 3;

export default function Changelog({entries,authors={}}:{entries:ChangelogEntry[];authors?:Record<string,string>}) {
    const [all,setAll] = useState(false);
    const shown = all ? entries : entries.slice(0,RECENT);
    return <>{shown.map(({date,label,updated,by,items},index) => <li key={date}>
      <div className="changelog-date"><time dateTime={date}>{label.replace(/^\d{4}年/,'')}</time><small>{date.slice(0,4)}</small>
        {index===0 && <span className="changelog-latest">最新</span>}{updated && <span className="changelog-updated">已正式更新</span>}
        {by && authors[by] && <span className="changelog-by">更新人：{authors[by]}</span>}</div>
      <div className="settings-timeline-content">{items.map(([title,...paragraphs]) => <div key={title}><strong>{title}</strong>{paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}</div>)}</div>
    </li>)}
    {!all && entries.length>RECENT && <li className="changelog-more"><button type="button" onClick={() => setAll(true)}>查看更早的更新<ChevronDown size={14} aria-hidden="true"/></button></li>}</>;
}
