import {ClientEvent, Method, type EventType, type MatrixClient, type MatrixEvent} from 'matrix-js-sdk';
import {useEffect, useState} from 'react';

export type PackKind = 'sticker' | 'emoji';
export type PackImage = {url:string; body?:string; usage?:string[]; info?:{mimetype?:string; w?:number; h?:number; size?:number}};
export type ImagePack = {slug?:string; pack?:{display_name?:string; usage?:string[]; attribution?:string}; images:Record<string,PackImage>};
type SavedPacks = {packs:ImagePack[]};
type TelegramImage = {fileId:string; fileUniqueId:string; emoji:string; mimeType:string; width?:number; height?:number; size?:number};
type TelegramPack = {kind?:PackKind; slug:string; title:string; stickers:TelegramImage[]};

const savedType = 'ru.mangokokos.larpgram.packs' as EventType.Direct;
const importUrl = import.meta.env.VITE_STICKER_IMPORT_URL || 'https://stickers.mango-kokos.ru/import';
const validName = /^[a-z0-9_]{1,64}$/i;
const validId = /^[a-z0-9_-]{1,64}$/i;
const checked = new WeakMap<MatrixClient,Map<string,number>>();
const operations = new WeakMap<MatrixClient,Promise<unknown>>();
const hour = 60 * 60 * 1000;

export function isMxc(value:unknown):value is string {
 return typeof value==='string' && /^mxc:\/\/[a-z0-9.:[\]-]+\/[a-z0-9_-]+$/i.test(value);
}

export function packImages(value:ImagePack|undefined, usage:string) {
 if (!value?.images || typeof value.images!=='object') return [];
 return Object.entries(value.images).flatMap(([shortcode,image])=>{
  if (!isMxc(image?.url)) return [];
  const allowed=image.usage??value.pack?.usage;
  return Array.isArray(allowed)&&allowed.length&&!allowed.includes(usage)?[]:[{...image,shortcode,name:image.body||shortcode}];
 });
}

function savedPacks(client:MatrixClient|null):ImagePack[] {
 const content=client?.getAccountData(savedType)?.getContent() as Partial<SavedPacks>|undefined;
 return Array.isArray(content?.packs)?content.packs:[];
}

function telegramSource(slug:string|undefined) {
 const match=slug?.match(/^tg-(emoji-)?([a-z0-9_]{1,64})$/i);
 return match ? {name:match[2],kind:(match[1]?'emoji':'sticker') as PackKind} : null;
}

function parsePackName(input:string, kind:PackKind) {
 const value=input.trim();
 if (validName.test(value)) return value;
 try {
  const url=new URL(value.includes('://')?value:'https://'+value);
  const [action,name,...rest]=url.pathname.split('/').filter(Boolean);
  if (url.protocol==='https:'&&url.hostname==='t.me'&&action===(kind==='emoji'?'addemoji':'addstickers')&&validName.test(name??'')&&!rest.length) return name;
 } catch { /* Invalid Telegram link. */ }
 throw new Error('Вставьте короткое имя или ссылку на набор Telegram.');
}

function exclusive<T>(client:MatrixClient, work:()=>Promise<T>):Promise<T> {
 const next=(operations.get(client)??Promise.resolve()).catch(()=>{}).then(work);
 operations.set(client,next);
 return next;
}

async function updatePack(client:MatrixClient, name:string, kind:PackKind, current?:ImagePack) {
 const metadata=await fetch(importUrl+'/pack?'+new URLSearchParams({name,...(current?{sync:'1'}:{})}),{signal:AbortSignal.timeout(25000)});
 if (metadata.status===404) throw new Error('Набор не найден в Telegram.');
 if (!metadata.ok) throw new Error('Не удалось загрузить набор Telegram.');
 const source=await metadata.json() as TelegramPack;
 if ((source.kind??'sticker')!==kind) throw new Error(kind==='emoji'?'Это набор стикеров.':'Это набор эмодзи.');
 if (!Array.isArray(source.stickers)||!telegramSource(source.slug)) throw new Error('Сервис вернул неверный формат набора.');
 const usage=kind==='emoji'?'emoticon':'sticker';
 const known=current??savedPacks(client).find(pack=>pack.slug?.toLowerCase()===source.slug.toLowerCase());
 const missing=source.stickers.filter(item=>typeof item?.fileUniqueId==='string'&&validId.test(item.fileUniqueId)&&!known?.images?.[item.fileUniqueId]);
 if (!missing.length&&known) return 0;
 const added:Record<string,PackImage>=Object.create(null);
 for (let index=0;index<missing.length;index+=4) {
  await Promise.all(missing.slice(index,index+4).map(async item=>{
   try {
    const response=await fetch(importUrl+'/file?'+new URLSearchParams({id:item.fileId,uid:item.fileUniqueId}),{signal:AbortSignal.timeout(60000)});
    if (!response.ok) return;
    const file=await response.blob();
    if (!/^image\/(webp|png|jpeg|gif)$/i.test(file.type)||!file.size) return;
    const {content_uri}=await client.uploadContent(file,{type:file.type,includeFilename:false});
    added[item.fileUniqueId]={url:content_uri,body:item.emoji,usage:[usage],info:{mimetype:file.type,w:item.width,h:item.height,size:file.size}};
   } catch { /* Keep existing items and retry missing files on the next sync. */ }
  }));
 }
 if (!Object.keys(added).length) throw new Error('Не удалось сохранить файлы набора.');
 const userId=client.getUserId();
 if (!userId) throw new Error('Сессия истекла.');
 const accountPath='/user/'+encodeURIComponent(userId)+'/account_data/'+encodeURIComponent(savedType);
 const latest=await client.http.authedRequest<SavedPacks>(Method.Get,accountPath).catch((error:unknown)=>{
  if ((error as {errcode?:string})?.errcode==='M_NOT_FOUND') return {packs:[]};
  throw error;
 });
 if (!Array.isArray(latest.packs)) throw new Error('Не удалось прочитать сохранённые наборы.');
 const index=latest.packs.findIndex(pack=>pack.slug?.toLowerCase()===source.slug.toLowerCase());
 if (current&&index===-1) return 0; // A removal on another client wins over an automatic refresh.
 const existing=latest.packs[index];
 const images=Object.fromEntries(missing.flatMap(({fileUniqueId:id})=>added[id]?[[id,added[id]]]:[]));
 // Keep the original account order and append newly imported images to that pack.
 const updated={slug:existing?.slug??source.slug,pack:{display_name:source.title,usage:[usage]},images:{
  ...existing?.images,...Object.fromEntries(Object.entries(images).filter(([id])=>!existing?.images?.[id])),
 }};
 const packs=[...latest.packs];
 if (index===-1) packs.push(updated);
 else packs[index]={...existing,...updated,pack:{...existing.pack,...updated.pack}};
 await client.setAccountData(savedType,{...latest,packs} as unknown as Record<string,never>);
 return missing.length-Object.keys(added).length;
}

export function importPack(client:MatrixClient,input:string,kind:PackKind) {
 return exclusive(client,()=>updatePack(client,parsePackName(input,kind),kind));
}

export function useSavedPacks(client:MatrixClient|null, active:boolean) {
 const [packs,setPacks]=useState(()=>savedPacks(client));
 useEffect(()=>{
  const read=()=>setPacks(savedPacks(client));
  const accountChanged=(event:MatrixEvent)=>{if(event.getType()===savedType)read()};
  read();
  if (!client) return;
  client.on(ClientEvent.AccountData,accountChanged);
  return ()=>{client.off(ClientEvent.AccountData,accountChanged)};
 },[client]);
 useEffect(()=>{
  if (!active||!client) return;
  const matrix=client;
  function refresh() {
   const times=checked.get(matrix)??new Map<string,number>();
   checked.set(matrix,times);
   for (const pack of savedPacks(matrix)) {
    const source=telegramSource(pack?.slug);
    if (!source||!pack.slug||Date.now()-(times.get(pack.slug)??0)<hour) continue;
    times.set(pack.slug,Date.now());
    void exclusive(matrix,()=>updatePack(matrix,source.name,source.kind,pack)).catch(()=>{});
   }
  }
  refresh();
  const interval=setInterval(refresh,hour);
  return ()=>clearInterval(interval);
 },[client,active,packs]);
 return packs;
}

export function emojiToken(shortcode:string) { return ':tg_'+shortcode+':'; }

const escapeHtml=(text:string)=>text.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]!);

export function draftEmotes(packs:ImagePack[]){
 return new Map(packs.flatMap(pack=>packImages(pack,'emoticon')).map(image=>[emojiToken(image.shortcode),image]));
}

export function packMessage(text:string,packs:ImagePack[]) {
 const emotes=draftEmotes(packs);
 const shortcode=/:tg_[a-z0-9_-]{1,64}:/gi;
 const body=text.replace(shortcode,token=>emotes.get(token)?.name??token);
 if (body===text&&!Array.from(text.matchAll(shortcode)).some(match=>emotes.has(match[0]))) return {body};
 const formatted_body=text.split(/(:tg_[a-z0-9_-]{1,64}:)/gi).map(part=>{
  const image=emotes.get(part);
  return image?`<img data-mx-emoticon src="${escapeHtml(image.url)}" alt="${escapeHtml(image.name)}" height="24" />`:escapeHtml(part).replaceAll('\n','<br>');
 }).join('');
 return {body,format:'org.matrix.custom.html' as const,formatted_body};
}

export function inlineEmotes(html:unknown):(string|{url:string;name:string})[]|null {
 if (typeof html!=='string'||!html.includes('data-mx-emoticon')) return null;
 const template=document.createElement('template');
 template.innerHTML=html;
 let found=false;
 const read=(node:Node):(string|{url:string;name:string})[]=>{
  if (node.nodeType===Node.TEXT_NODE) return [node.textContent??''];
  if (!(node instanceof Element)||node.matches('mx-reply,script,style,template')) return [];
  if (node.matches('img')) {
   const url=node.getAttribute('src');
   const name=node.getAttribute('alt')||'☺';
   if (!node.hasAttribute('data-mx-emoticon')||!isMxc(url)) return [name];
   found=true;
   return [{url,name}];
  }
  if (node.matches('br')) return ['\n'];
  const children=Array.from(node.childNodes).flatMap(read);
  return node.matches('p,div')&&node.nextSibling?[...children,'\n']:children;
 };
 const parts=Array.from(template.content.childNodes).flatMap(read);
 return found?parts:null;
}
