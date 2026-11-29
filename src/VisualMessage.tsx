import {useState,type ReactNode} from 'react';
import type {MatrixClient,MatrixEvent} from 'matrix-js-sdk';
import {Attachment,inlineMediaWidth} from './Attachment';

export function VisualMessage({client,items,header,caption,stamp,selectedId,albumActions}:{
  client:MatrixClient;items:MatrixEvent[];header?:ReactNode;caption?:ReactNode;stamp:ReactNode;
  selectedId?:string;albumActions?:(event:MatrixEvent,index:number)=>ReactNode;
}){
  const [measuredWidth,setMeasuredWidth]=useState<number>();
  const album=items.length>1;
  const info=items[0]?.getContent().info;
  const width=album?420:measuredWidth??inlineMediaWidth(Number(info?.w),Number(info?.h))??320;
  return <div className="visual-message" style={{width}}>
    {header&&<div className="visual-message-header">{header}</div>}
    <div className={album?'visual-message-media album-grid':'visual-message-media'}>
      {album?items.map((item,index)=>{
        const id=index>0?item.getId():undefined;
        return <div className="visual-message-item" key={item.getId()} data-event-id={id}
          data-search-target={!!id&&selectedId===id} tabIndex={id?-1:undefined}>
          <Attachment client={client} event={item}/>
          {index>0&&albumActions?.(item,index)}
        </div>;
      }):<Attachment client={client} event={items[0]} onInlineWidth={setMeasuredWidth}/>}
      {!caption&&stamp}
    </div>
    {caption&&<div className="visual-message-caption">{caption}{stamp}</div>}
  </div>;
}
