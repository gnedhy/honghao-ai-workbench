import {useRef,useState} from "react";
import styles from "../components/WorkbenchSurface.module.css";
import {base,type Meeting} from "./meetingsModel";

export function MeetingsTranscript({record,seq,onDraft}:{record:Meeting;seq?:number;onDraft?:(seq:number)=>void}) {
  const audio=useRef<HTMLAudioElement>(null);
  const [time,setTime]=useState(-1);
  const [error,setError]=useState("");
  const playing=record.cues.filter(c=>c.t_start!==null && c.t_start<=time).at(-1)?.seq;
  async function listen(at:number) {
    if (!audio.current) return;
    try {audio.current.currentTime=at; await audio.current.play();setError("");}
    catch {setError("录音暂时无法播放，请重试");}
  }
  return <section aria-label="会议原话" className={styles.section}>
    {record.has_audio && <audio style={{width:"100%"}} ref={audio} controls preload="metadata" src={base+"/records/"+record.id+"/audio"} onTimeUpdate={e=>setTime(e.currentTarget.currentTime)} />}
    {error && <p role="alert">{error}</p>}
    {record.cues.filter(c=>!seq || c.seq===seq).map(c=><div key={c.seq} className="personal-account-scope" style={c.seq===playing?{background:"var(--selected)",borderLeft:"2px solid var(--green)",paddingLeft:10}:undefined}><div className="audit-toolbar">
      <strong>{c.speaker_label}</strong>
      {record.has_audio && c.t_start!==null && <button type="button" className="secondary-button" onClick={()=>void listen(c.t_start!)}>回听原话 {Math.floor(c.t_start/60)}:{String(Math.floor(c.t_start%60)).padStart(2,"0")}</button>}
      </div><p>{c.words}</p>{onDraft && <button type="button" className="secondary-button" onClick={()=>onDraft(c.seq)}>从此句建草稿</button>}
    </div>)}
  </section>;
}
