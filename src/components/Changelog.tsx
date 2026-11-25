export type ChangelogEntry = {date:string;label:string;updated:boolean;items:string[][]};
export const changelogUrl = new URL('./changelog.json', import.meta.url).href;

export default function Changelog({entries}:{entries:ChangelogEntry[]}) {
    return <>{entries.map(({date,label,updated,items}) => <li key={date}>
      <div className="changelog-date"><time dateTime={date}>{label}</time>{updated && <span className="changelog-updated">已正式更新</span>}</div>
      <div className="settings-timeline-content">{items.map(([title,...paragraphs]) => <div key={title}><strong>{title}</strong>{paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}</div>)}</div>
    </li>)}</>;
}
