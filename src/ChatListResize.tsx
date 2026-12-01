import {useEffect,useRef,useState,type PointerEvent} from 'react';

const minimum=72;
const maximum=520;
const storageKey='larpgram-chat-list-width';

const detailsMinimum=224;
const detailsMaximum=640;

export function usePanelWidth(panel:'chats'|'details'='chats'){
 const details=panel==='details';
 const storage=details?'larpgram-details-width':storageKey;
 const min=details?detailsMinimum:minimum;
 const max=details?detailsMaximum:maximum;
 const [width,setWidth]=useState<number|null>(()=>{
 try{
  const value=Number(localStorage.getItem(storage));
  if(value>=min&&value<=max)return value;
 }catch{}
 return null;
 });
 return {width,min,max,setWidth,storage,details};
}

export function ChatListResize({width,setWidth,min,max:maximum,storage,details,ownProfile=false}:ReturnType<typeof usePanelWidth>&{ownProfile?:boolean}){
 const minimum=ownProfile?288:min;
 const handle=useRef<HTMLDivElement>(null);
 const drag=useRef<{id:number;x:number;initial:number;current:number;maximum:number}|null>(null);
 const [dragging,setDragging]=useState(false);
 const [renderedWidth,setRenderedWidth]=useState<number>();

 useEffect(()=>{
  const panel=handle.current?.parentElement;
  if(!panel)return;
  const measure=()=>setRenderedWidth(Math.round(panel.getBoundingClientRect().width));
  const observer=new ResizeObserver(measure);
  measure();
  observer.observe(panel);
  return ()=>observer.disconnect();
 },[]);

 function bounds(){
  const rail=handle.current?.parentElement;
  const layout=rail?.parentElement;
  const layoutStyle=layout&&getComputedStyle(layout);
  const gap=parseFloat(layoutStyle?.columnGap??'')||0;
  const padding=(parseFloat(layoutStyle?.paddingLeft??'')||0)+(parseFloat(layoutStyle?.paddingRight??'')||0);
  const layoutWidth=(layout?.clientWidth??innerWidth)-padding;
  const reserve=details
   ?(rail&&getComputedStyle(rail).position==='absolute'?0:Math.min(300,layoutWidth*.38))
   :320;
  return {
   width:rail?.getBoundingClientRect().width??width??minimum,
   maximum:Math.min(maximum,Math.max(minimum,Math.floor(layoutWidth-reserve-gap))),
  };
 }

 function save(value:number){
  try{localStorage.setItem(storage,String(value))}catch{}
 }

 function finish(event:PointerEvent<HTMLDivElement>){
  if(drag.current?.id!==event.pointerId)return;
  const {initial,current}=drag.current;
  if(current!==initial)save(current);
  drag.current=null;
  setDragging(false);
 }

 return <div ref={handle} className="chat-list-resize" data-dragging={dragging} data-side={details?'left':'right'} role="separator" tabIndex={0}
  aria-label={details?'Ширина панели профиля':ownProfile?'Ширина личного профиля и настроек':'Ширина списка чатов'} aria-controls={details?'conversation-details':'chat-list'} aria-orientation="vertical"
  aria-valuemin={minimum} aria-valuemax={maximum} aria-valuenow={renderedWidth||width||(details?320:356)}
  title="Перетащите, чтобы изменить ширину панели"
  onPointerDown={event=>{
   if(event.button!==0||drag.current)return;
   const {width:initial,maximum}=bounds();
   drag.current={id:event.pointerId,x:event.clientX,initial,current:initial,maximum};
   event.currentTarget.focus({preventScroll:true});
   event.currentTarget.setPointerCapture(event.pointerId);
   setDragging(true);
  }}
  onPointerMove={event=>{
   const start=drag.current;
   if(!start||start.id!==event.pointerId)return;
   start.current=Math.round(Math.max(minimum,Math.min(start.maximum,start.initial+(event.clientX-start.x)*(details?-1:1))));
   setWidth(start.current);
  }}
  onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
  onKeyDown={event=>{
   const current=bounds();
   const values:Record<string,number>={ArrowLeft:current.width+(details?16:-16),ArrowRight:current.width+(details?-16:16),Home:minimum,End:current.maximum};
   const target=values[event.key];
   if(typeof target!=='number')return;
   event.preventDefault();
   const next=Math.round(Math.max(minimum,Math.min(current.maximum,target)));
   setWidth(next);
   save(next);
  }}/>;
}
