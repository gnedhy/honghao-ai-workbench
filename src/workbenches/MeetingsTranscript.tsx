import {useRef,useState} from "react";
import {Play,Plus} from "lucide-react";
import css from "./Meetings.module.css";
import styles from "../components/WorkbenchSurface.module.css";
import {base,type Meeting} from "./meetingsModel";

export function MeetingsTranscript({record,seq,onDraft}:{record:Meeting;seq?:number;onDraft?:(seq:number)=>void}) {
  const audio=useRef<HTMLAudioElement>(null);
  const [time,setTime]=useState(-1);
  const [error,setError]=useState("");
  const playing=record.cues.filter(c=>c.t_start!==null && c.t_start<=time).at(-1)?.seq;
  async function listen(at:number) {
    if (!audio.current) return;
    try {setError("");audio.current.currentTime=at;await audio.current.play();}
    catch(e) {if((e as Error).name!=="AbortError")setError("录音暂时无法播放，请重试");}
  }
  return <section aria-label="会议原话" className={styles.section}>
    {record.has_audio && <audio style={{width:"100%",display:"block"}} ref={audio} controls={!seq} preload="metadata"
      onLoadedMetadata={async ({currentTarget:player})=>{
        // Chromium sizes native controls to the visible part of a sliding drawer.
        await Promise.allSettled(player.closest("dialog")?.getAnimations().map(a=>a.finished)??[]);
        player.controls=true;
      }} src={base+"/records/"+record.id+"/audio"} onTimeUpdate={e=>setTime(e.currentTarget.currentTime)} />}
    {error && <p role="alert">{error}</p>}
    {record.cues.filter(c=>!seq || c.seq===seq).map(c=><div key={c.seq} className={css.cue} data-cue={c.seq} style={c.seq===playing?{background:"var(--selected)",borderLeft:"2px solid var(--text)",paddingLeft:10}:undefined}><div className="audit-toolbar">
      <strong>{c.speaker_label}</strong>
      {record.has_audio && c.t_start!==null && <button type="button" className="secondary-button" onClick={()=>void listen(c.t_start!)}><Play size={13}/>回听原话 {Math.floor(c.t_start/60)}:{String(Math.floor(c.t_start%60)).padStart(2,"0")}</button>}
      {onDraft && <button type="button" className="inline-action" onClick={()=>onDraft(c.seq)}><Plus size={13}/>从此句建草稿</button>}</div><p>{c.words}</p>
    </div>)}
  </section>;
}
