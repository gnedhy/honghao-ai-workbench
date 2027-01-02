import {useState} from 'react';
import {TodoTitle,type TodoSwitch} from '../components/PageTabs';
import {TopBar,type ScreenChromeProps} from '../components/TopBar';
import {AiWork} from '../workbenches/AiWork';

/** AI工作：和团队工作同一种页面，没有单独的标签 */
export function TaskBoardScreen({todoSwitch,work,...chrome}:ScreenChromeProps&{todoSwitch?:TodoSwitch;work:Omit<Parameters<typeof AiWork>[0],'slot'>}) {
  const [slot,setSlot]=useState<HTMLSpanElement|null>(null);
  return <main className="app-main">
    <TopBar {...chrome} title="AI工作" titleSwitch={todoSwitch&&<TodoTitle {...todoSwitch}/>} action={<span ref={setSlot} className="workbench-actions"/>}/>
    <section className="workspace-layout workspace-layout--workbench is-module-open"><AiWork {...work} slot={slot}/></section>
  </main>;
}
