export type StickerBounds={
  x:number;y:number;width:number;height:number;sourceWidth:number;sourceHeight:number;
};

type ImageDecoderConstructor={
  new(init:{type:string;data:ArrayBuffer;preferAnimation:boolean}):{
    tracks:{ready:Promise<void>;selectedTrack:{frameCount:number}|null};
    completed:Promise<void>;
    decode(options:{frameIndex:number}):Promise<{image:VideoFrame}>;
    close():void;
  };
  isTypeSupported(type:string):Promise<boolean>;
};

function alphaBounds(sourceWidth:number,sourceHeight:number){
  const scale=Math.min(1,512/Math.max(sourceWidth,sourceHeight));
  const canvas=document.createElement('canvas');
  const width=canvas.width=Math.max(1,Math.round(sourceWidth*scale));
  const height=canvas.height=Math.max(1,Math.round(sourceHeight*scale));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)return;
  let left=width,top=height,right=0,bottom=0;
  return {
    include(frame:CanvasImageSource){
      ctx.clearRect(0,0,width,height);
      ctx.drawImage(frame,0,0,width,height);
      const {data}=ctx.getImageData(0,0,width,height);
      for(let y=0;y<height;y++){
        for(let x=0;x<width;x++){
          if(data[(y*width+x)*4+3]===0)continue;
          if(x<left)left=x;
          if(x>=right)right=x+1;
          if(y<top)top=y;
          if(y>=bottom)bottom=y+1;
        }
      }
      return left===0&&top===0&&right===width&&bottom===height;
    },
    result():StickerBounds|undefined{
      if(right<=left||bottom<=top)return;
      return {
        x:left*sourceWidth/width,y:top*sourceHeight/height,
        width:(right-left)*sourceWidth/width,height:(bottom-top)*sourceHeight/height,
        sourceWidth,sourceHeight,
      };
    },
  };
}

// Browsers with a still-image decoder can crop PNG and WebP once their headers rule out animation.
function isStillImage(type:string,data:ArrayBuffer){
  const view=new DataView(data);
  if(type==='image/webp'&&view.byteLength>20){
    const chunk=view.getUint32(12);
    return chunk===0x56503820||chunk===0x5650384c||(chunk===0x56503858&&(view.getUint8(20)&2)===0);
  }
  if(type==='image/png'){
    for(let pos=8;pos+12<=view.byteLength;){
      const chunk=view.getUint32(pos+4);
      if(chunk===0x6163544c)return false;
      if(chunk===0x49444154)return true;
      pos+=12+view.getUint32(pos);
    }
  }
  return false;
}

export async function measureSticker(blob:Blob,signal:AbortSignal):Promise<StickerBounds|undefined>{
  if(blob.type==='image/jpeg'||blob.size>8*1024*1024)return;
  const Decoder=(globalThis as {ImageDecoder?:ImageDecoderConstructor}).ImageDecoder;
  try{
    const data=await blob.arrayBuffer();
    signal.throwIfAborted();
    if(Decoder&&await Decoder.isTypeSupported(blob.type)){
      const decoder=new Decoder({data,type:blob.type,preferAnimation:true});
      try{
        await decoder.tracks.ready;
        await decoder.completed;
        const count=decoder.tracks.selectedTrack?.frameCount??0;
        if(count>120)return;
        let bounds:ReturnType<typeof alphaBounds>;
        for(let i=0;i<count;i++){
          signal.throwIfAborted();
          const {image}=await decoder.decode({frameIndex:i});
          try{
            bounds??=alphaBounds(image.displayWidth,image.displayHeight);
            if(bounds?.include(image))break;
          }finally{image.close()}
        }
        return bounds?.result();
      }finally{decoder.close()}
    }
    if(isStillImage(blob.type,data)){
      const image=await createImageBitmap(blob);
      try{
        signal.throwIfAborted();
        const bounds=alphaBounds(image.width,image.height);
        bounds?.include(image);
        return bounds?.result();
      }finally{image.close()}
    }
  }catch{
    // An unavailable decoder must not prevent the original sticker from rendering.
  }
}
