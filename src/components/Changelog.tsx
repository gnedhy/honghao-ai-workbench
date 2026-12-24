import {useState} from 'react';
import {ChevronDown} from 'lucide-react';

import {UserAvatar} from './UserAvatar';
import {mergedAt,ordered,type ChangelogEntry,type ChangelogGroup} from './changelogOrder';

/** by 是更新人的账号编号；姓名和头像由 /api/changelog/authors 按账号资料返回，不写进仓库。 */
export type ChangelogAuthor = {id:string;display_name:string;avatar_id:number|null};
export type {ChangelogEntry};
export {authorIds} from './changelogOrder';
export const changelogUrl = new URL('./changelog.json', import.meta.url).href;
const RECENT = 3;

function Group({group,date,latest,author}:{author?:ChangelogAuthor;group:ChangelogGroup;date:string;latest:boolean}) {
  const [only] = group.items.length===1 ? group.items : [];
  const plain = only && only[0]===group.title;
  return <section className="changelog-group">
    <h4 className="changelog-group__head"><strong>{group.title}</strong><span className="changelog-group__tags">{group.merged_at && <time className="changelog-time" dateTime={group.merged_at}>{mergedAt(group.merged_at,date)}</time>}{latest && <span className="changelog-latest">最新</span>}</span>
      {author && <span className="changelog-by" title={`更新人：${author.display_name}`}><UserAvatar user={author} className="changelog-by__avatar"/><span className="sr-only">更新人：</span>{author.display_name}</span>}
    </h4>
    {plain ? only.slice(1).map(paragraph => <p key={paragraph}>{paragraph}</p>)
      : <ul className="changelog-items">{group.items.map(([title,...paragraphs],index) => <li key={index}><b>{title}</b>{paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}</li>)}</ul>}
  </section>;
}

export default function Changelog({entries,authors={}}:{entries:ChangelogEntry[];authors?:Record<string,ChangelogAuthor>}) {
    const [all,setAll] = useState(false);
    const shown = all ? entries : entries.slice(0,RECENT);
    return <>{shown.map(({date,label,version,groups},index) => <li key={date}>
      <div className="changelog-date"><time dateTime={date}>{label}</time>
        <span className="changelog-count">{groups.reduce((sum,group) => sum+group.items.length,0)}项更新</span>{version && <span className="changelog-count" title="系统版本">v{version}</span>}</div>
      <div className="settings-timeline-content">{ordered(groups).map((group,i) => <Group key={group.pr ?? `${date}-${i}`} group={group} author={group.by ? authors[group.by] : undefined} date={date} latest={index===0 && i===0}/>)}</div>
    </li>)}
    {!all && entries.length>RECENT && <li className="changelog-more"><button type="button" onClick={() => setAll(true)}>查看更早的更新<ChevronDown size={14} aria-hidden="true"/></button></li>}</>;
}
