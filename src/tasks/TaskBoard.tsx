import {useCallback,useEffect,useRef,useState,type DragEvent} from 'react';
import {DragCardLabel,useDragCard} from '../components/BoardDrag';
import {toast} from '../components/Toaster';
import type {TaskItem} from '../types';
import {BoardColumn,type TaskCardActions} from './BoardColumn';
import {taskBoardGroups} from './taskBoardGroups';
import {columnOf,moveRefusal,performMove,taskMove,type TaskColumn,type TaskMove} from './taskMoves';

type Pending={task:TaskItem;to:TaskColumn;kind:TaskMove['kind']};

/** 松手后卡片先留在新的一列，等列表里的状态跟上再按真实状态显示。 */
const settled=({task,kind}:Pending,current:TaskItem|undefined)=>!current||current.status!==task.status&&!(current.status==='queued'&&kind!=='accept');

export function TaskBoard({tasks,project,onMoved,onTaskSaved,onDataRetry,onAccessLost,...actions}:TaskCardActions&{
  tasks:TaskItem[];project:(id:string|null)=>string;onMoved:(task:TaskItem)=>void;
  onTaskSaved:(task:TaskItem)=>void;onDataRetry:()=>void;onAccessLost:(error:unknown)=>void;
}) {
  const board=useRef<HTMLDivElement>(null);
  const {start,stop,land,landing}=useDragCard();
  const [held,setHeld]=useState<{task:TaskItem;height:number;preview:HTMLElement}|null>(null);
  const [over,setOver]=useState<TaskColumn|null>(null);
  const [pending,setPending]=useState<Pending[]>([]);
  const dragging=useRef<TaskItem|null>(null);const frame=useRef(0);
  const finish=useCallback(()=>{cancelAnimationFrame(frame.current);stop();dragging.current=null;setHeld(null);setOver(null);},[stop]);
  useEffect(()=>()=>cancelAnimationFrame(frame.current),[]);
  useEffect(()=>{
    setPending(current=>{const next=current.filter(item=>!settled(item,tasks.find(task=>task.id===item.task.id)));return next.length===current.length?current:next;});
    // 拖动途中任务自己变了状态，原来的动作就不成立了。
    const task=dragging.current;
    if(task&&!landing()&&tasks.find(row=>row.id===task.id)?.status!==task.status)finish();
  },[tasks,finish,landing]);
  const home=()=>board.current?.querySelector('.drag-slot.is-active');
  const place=(task:TaskItem)=>pending.find(item=>item.task.id===task.id)?.to??columnOf(task);
  const lift=(event:DragEvent<HTMLElement>,task:TaskItem)=>{
    event.dataTransfer.setData('text/plain',task.id);event.dataTransfer.effectAllowed='move';
    const {height,preview}=start(event);dragging.current=task;
    // 起拖这一帧不能改原卡片的布局，否则浏览器会取消拖动。
    frame.current=requestAnimationFrame(()=>setHeld({task,height,preview}));
  };
  const run=async(task:TaskItem,to:TaskColumn,move:TaskMove)=>{
    setPending(current=>[...current,{task,to,kind:move.kind}]);
    try{
      const saved=await performMove(task,move,actions.ownerId);
      if(saved)onTaskSaved(saved);
      if(move.kind==='accept')toast('已验收通过。',{tone:'success'});
    }catch(error){
      const status=(error as {status?:number}).status??0;
      setPending(current=>current.filter(item=>item.task.id!==task.id));
      if([401,403,404].includes(status))onAccessLost(error);
      toast([402,429].includes(status)?(error as Error).message:move.failed+'，已重新读取任务，请以最新状态为准。',{tone:'error'});
    }
    onDataRetry();onMoved(task);
  };
  const drop=(to:TaskColumn,column:HTMLElement)=>{
    const task=dragging.current;
    if(!task||landing())return;
    const same=place(task)===to,move=same?null:taskMove(task,to,actions.chatEnabled);
    if(!same&&!move)toast(moveRefusal(task,to,actions.chatEnabled),{tone:'info'});
    land(move?column.querySelector('.drop-hint'):home(),()=>{finish();if(move)void run(task,to,move);});
  };
  return <div className="task-panel-board" data-drag-board="" ref={board}>{held&&<DragCardLabel card={held.preview} action={over&&over!==place(held.task)?taskMove(held.task,over,actions.chatEnabled):null}/>}{taskBoardGroups.map(group=>{
    const move=held&&place(held.task)!==group.id?taskMove(held.task,group.id,actions.chatEnabled):null;
    const mine=tasks.filter(task=>place(task)===group.id);
    // 刚放进来的排在最上面，和凹槽的位置一致。
    const moved=mine.filter(task=>pending.some(item=>item.task.id===task.id));
    return <BoardColumn key={group.id} group={group} tasks={moved.length?[...moved,...mine.filter(task=>!moved.includes(task))]:mine} project={project} {...actions}
      drop={{move,over:over===group.id,closed:Boolean(held&&!move&&place(held.task)!==group.id),height:held?.height??0,heldId:held?.task.id,
        busy:task=>pending.find(item=>item.task.id===task.id)?.kind,
        onLift:lift,onEnd:()=>{if(!landing())land(home(),finish);},
        // 放不进去的列也接住，松手后说明原因。
        onOver:event=>{if(!dragging.current)return;event.preventDefault();event.dataTransfer.dropEffect='move';if(!landing())setOver(group.id);},
        onLeave:event=>{if(!landing()&&!event.currentTarget.contains(event.relatedTarget as Node))setOver(current=>current===group.id?null:current);},
        onDrop:event=>{event.preventDefault();drop(group.id,event.currentTarget);}}}/>;
  })}</div>;
}
