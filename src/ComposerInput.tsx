import {useImperativeHandle,useLayoutEffect,useMemo,useRef,type Ref} from 'react';
import {useMatrixMedia} from './Avatar';
import {draftEmotes,type ImagePack} from './imagePacks';

export type ComposerInputHandle={focus:()=>void;insert:(text:string)=>void;backspace:()=>void};

function editorText(root:ParentNode):string{
 let text='';
 for(const node of root.childNodes){
  if(node.nodeType===Node.TEXT_NODE){text+=node.textContent;continue}
  if(!(node instanceof HTMLElement))continue;
  if(node.dataset.emote){text+=node.dataset.emote;continue}
  if(node.tagName==='BR'){if(node.nextSibling)text+='\n';continue}
  const block=node.matches('div,p');
  if(block&&node.previousSibling&&!text.endsWith('\n'))text+='\n';
  text+=editorText(node);
  if(block&&node.nextSibling&&!(node.nextSibling instanceof HTMLElement&&node.nextSibling.matches('div,p')))text+='\n';
 }
 return text;
}

export function ComposerInput({ref,value,packs,onChange,onTyping,onFiles,label="Сообщение"}:{
 ref:Ref<ComposerInputHandle>;label?:string;value:string;packs:ImagePack[];onChange:(value:string)=>void;onTyping:()=>void;onFiles:(files:File[])=>void;
}){
 const field=useRef<HTMLDivElement>(null);
 const savedSelection=useRef<Range|null>(null);
 const pickerEdit=useRef(false);
 const composing=useRef(false);
 const media=useMatrixMedia();
 const emotes=useMemo(()=>draftEmotes(packs),[packs]);

 function renderParts(text:string){
  const fragment=document.createDocumentFragment();
  for(const part of text.split(/(:tg_[a-z0-9_-]{1,64}:)/gi)){
   const emoji=emotes.get(part);
   if(!emoji){if(part)fragment.append(part);continue}
   const node=document.createElement('span');
   node.dataset.emote=part;
   node.contentEditable='false';
   node.className='composer-emoticon';
   node.textContent=emoji.name;
   fragment.append(node);
  }
  return fragment;
 }

 function loadImages(root:HTMLElement){
  for(const node of root.querySelectorAll<HTMLElement>('[data-emote]:not(:has(img))')){
   const emoji=emotes.get(node.dataset.emote??'');
   if(!emoji||!media)continue;
   void media.load(emoji.url,true).then(url=>{
    if(!url||!node.isConnected||node.firstElementChild)return;
    const image=document.createElement('img');
    image.src=url;
    image.alt=emoji.name;
    image.draggable=false;
    node.replaceChildren(image);
   });
  }
 }

 useLayoutEffect(()=>{
  const root=field.current!;
  if(!composing.current&&(editorText(root)!==value||
   (document.activeElement!==root&&root.querySelectorAll('[data-emote]').length!==value.split(/(:tg_[a-z0-9_-]{1,64}:)/gi).filter(part=>emotes.has(part)).length))){
   root.replaceChildren(renderParts(value));
   savedSelection.current=null;
  }
  loadImages(root);
 });

 function focus(){
  const root=field.current;
  if(!root||document.activeElement===root)return;
  root.focus();
  const selection=window.getSelection();
  if(!selection)return;
  const previous=savedSelection.current;
  if(previous&&root.contains(previous.startContainer)&&root.contains(previous.endContainer)){
   selection.removeAllRanges();
   selection.addRange(previous);
  }else selection.collapse(root,root.childNodes.length);
 }

 function edit(command:'insertHTML'|'delete',text=''){
  focus();
  pickerEdit.current=true;
  try{
   const container=document.createElement('div');
   container.append(renderParts(text));
   document.execCommand(command,false,container.innerHTML);
   const selection=window.getSelection();
   const node=selection?.anchorNode;
   const emoji=(node instanceof Element?node:node?.parentElement)?.closest('[data-emote]');
   if(selection?.isCollapsed&&emoji&&field.current?.contains(emoji)){
    const range=document.createRange();
    range.setStartAfter(emoji);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
   }
  }finally{pickerEdit.current=false}
 }

 useImperativeHandle(ref,()=>({focus,insert:text=>edit('insertHTML',text),backspace:()=>edit('delete')}));

 return <div ref={field} className="composer-input" role="textbox" aria-label={label} aria-multiline="true"
  data-empty={!value} data-placeholder={label} contentEditable suppressContentEditableWarning
  onBlur={event=>{
   const selection=window.getSelection();
   const range=selection?.rangeCount?selection.getRangeAt(0):null;
   if(range&&event.currentTarget.contains(range.commonAncestorContainer))savedSelection.current=range.cloneRange();
  }}
  onCompositionStart={()=>{composing.current=true}} onCompositionEnd={event=>{composing.current=false;onChange(editorText(event.currentTarget))}}
  onInput={event=>{
   const input=event.nativeEvent as InputEvent;
   if(!pickerEdit.current&&input.inputType?.startsWith('insert'))onTyping();
   onChange(editorText(event.currentTarget));
   loadImages(event.currentTarget);
  }}
  onPaste={event=>{
   event.preventDefault();
   const files=Array.from(event.clipboardData.files);
   if(files.length)onFiles(files);
   else document.execCommand('insertText',false,event.clipboardData.getData('text/plain'));
  }}
  onDrop={event=>{
   if(event.dataTransfer.files.length)return;
   event.preventDefault();
   document.execCommand('insertText',false,event.dataTransfer.getData('text/plain'));
  }}
  onKeyDown={event=>{
   if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing&&!composing.current&&event.keyCode!==229){
    event.preventDefault();
    event.currentTarget.closest('form')?.requestSubmit();
   }
  }}/>;
}
