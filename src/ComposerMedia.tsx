import {useEffect,useRef,useState} from 'react';
import {EventType,type MatrixClient,type MatrixEvent,type Room} from 'matrix-js-sdk';
import {Avatar,MatrixEmoticon} from './Avatar';
import {Icon} from './Icon';
import {emojiGroups} from './mediaEmojiGroups';
import {emojiToken,importPack,packImages,type ImagePack,type PackKind} from './imagePacks';

const gifHost='https://gifs.mango-kokos.ru';
const emojiIndex=new Map(emojiGroups.flatMap(group=>group.items.map(item=>[item.emoji,item] as const)));
const tabs=[['emoji','Эмодзи','emoji'],['sticker','Стикеры','sticker'],['gif','GIF','play']] as const;
const moods=[['happy','Смех и радость','emoji'],['love','Милое','heart'],['surprised','Удивление','sparkles']] as const;
export type MediaTab=typeof tabs[number][0];
type Tab=MediaTab;
type History={emoji:string[];stickers:string[];favorites:string[];gifs:Gif[]};
function historyFor(key:string):History {
 const empty={emoji:[],stickers:[],favorites:[],gifs:[]};
 try {
  const saved=JSON.parse(localStorage.getItem(key)??'null');
  if(!saved)return empty;
  const strings=(items:unknown)=>Array.isArray(items)?items.filter((value):value is string=>typeof value==='string'):[];
  const gifs=Array.isArray(saved.gifs)?saved.gifs.filter((item:Gif)=>item&&typeof item.id==='string'&&typeof item.description==='string'&&
   item.url?.startsWith('/gif-proxy/media?')&&item.previewUrl?.startsWith('/gif-proxy/media?')):[];
  return {emoji:strings(saved.emoji),stickers:strings(saved.stickers),favorites:strings(saved.favorites),gifs};
 }catch{return empty}
}
export type PickerGif={id:string;description:string;url:string;previewUrl:string};
type Gif=PickerGif;
type GifPage={query:string;items:Gif[];next?:string;error?:boolean};
type Sticker={name:string;url:string;pack?:Record<string,unknown>;info:{mimetype?:string;w?:number;h?:number;size?:number}};
type Pack={name:string;stickers:Sticker[];descriptor:boolean;key:string};

const pickerHistoryKey=(userId:string|null)=>'larpgram.media-picker.v1:'+userId;
function saveHistory(key:string,history:History){try{localStorage.setItem(key,JSON.stringify(history))}catch{}}
export function rememberPickerGif(userId:string,gif:PickerGif){
 const key=pickerHistoryKey(userId),history=historyFor(key);
 saveHistory(key,{...history,gifs:[gif,...history.gifs.filter(item=>item.id!==gif.id)].slice(0,18)});
}
export function rememberPickerSticker(userId:string,url:string){
 const key=pickerHistoryKey(userId),history=historyFor(key);
 saveHistory(key,{...history,stickers:[url,...history.stickers.filter(item=>item!==url)].slice(0,40)});
}

function proxyMedia(value:unknown):string|null{
 if(typeof value!=='string')return null;
 try{
  const url=new URL(value);
  if(url.origin===gifHost&&url.pathname==='/media')return '/gif-proxy/media'+url.search;
 }catch{}
 return null;
}

function stickerPacks(client:MatrixClient,room:Room,saved:ImagePack[],selected?:MatrixEvent){
 const account=(event:string)=>client.getAccountData(event as EventType.Direct)?.getContent();
 const roomEvents=(candidate:Room)=>candidate.currentState.getStateEvents('im.ponies.room_emotes');
 const linked=account('im.ponies.emote_rooms')?.rooms??{};
 const sentDescriptor=selected?.getContent()['ru.mangokokos.larpgram.pack'];
 const descriptor=saved.find(pack=>pack.slug&&pack.slug===sentDescriptor?.slug)??sentDescriptor;
 const packs=[
  ...(descriptor?[{value:descriptor,name:'Набор стикеров'}]:[]),
  {value:account('im.ponies.user_emotes'),name:'Мои стикеры'},
  ...saved.filter(value=>value!==descriptor).map(value=>({value,name:'Сохранённые'})),
  ...roomEvents(room).map(event=>({value:event.getContent(),name:room.name})),
  ...Object.keys(linked).filter(id=>id!==room.roomId).flatMap(id=>{
   const candidate=client.getRoom(id);
   return candidate?roomEvents(candidate).map(event=>({value:event.getContent(),name:candidate.name})):[];
  }),
 ];
 return packs.flatMap<Pack>(({value,name})=>{
  if(!value?.images||typeof value.images!=='object')return [];
  const stickers=Object.entries(value.images).flatMap<Sticker>(([shortcode,raw])=>{
   const image=raw as {url?:string;body?:string;usage?:string[];info?:Sticker['info']}|null;
   const usage=image?.usage??value.pack?.usage;
   if(!image||typeof image.url!=='string'||!/^mxc:\/\/[^/]+\/[^/]+$/.test(image.url)||Array.isArray(usage)&&!usage.includes('sticker'))return [];
   return [{name:typeof image.body==='string'&&image.body?image.body:shortcode,url:image.url,info:image.info??{},pack:typeof value.slug==='string'&&value.slug?value:undefined}];
  });
  return stickers.length?[{name:typeof value.pack?.display_name==='string'?value.pack.display_name:name,stickers,descriptor:value===descriptor,key:value.slug??stickers[0].url}]:[];
 });
}

export function ComposerMedia({tab,onTabChange,client,room,saved,insertEmoji,onBackspace,stageFile,busy,sendSticker,close,selectedSticker}:{tab:MediaTab;onTabChange:(tab:MediaTab)=>void;selectedSticker?:MatrixEvent;client:MatrixClient;room:Room;saved:ImagePack[];insertEmoji:(emoji:string)=>void;onBackspace:()=>void;stageFile:(file:File,gif:PickerGif)=>void;busy:boolean;sendSticker:(sticker:Sticker)=>void;close:()=>void}){
 const [query,setQuery]=useState('');
 const [page,setPage]=useState<GifPage|null>(null);
 const [request,setRequest]=useState<{attempt:number;cursor?:string}>({attempt:0});
 const [selecting,setSelecting]=useState(false);
 const [downloadError,setDownloadError]=useState(false);
 const historyKey=pickerHistoryKey(client.getUserId());
 const [history,setHistory]=useState(()=>historyFor(historyKey));
 const [section,setSection]=useState('');
 const search=useRef<HTMLInputElement>(null);
 const scroll=useRef<HTMLDivElement>(null);
 function remember<K extends keyof History>(kind:K,update:(value:History[K])=>History[K]) {
  const next={...history,[kind]:update(history[kind])};
  setHistory(next);saveHistory(historyKey,next);
 }
 const [importKind,setImportKind]=useState<PackKind|null>(null);
 const [importInput,setImportInput]=useState('');
 const [importing,setImporting]=useState(false);
 const [importError,setImportError]=useState('');
 const [importNotice,setImportNotice]=useState('');
 function selectTab(value:Tab) {
  onTabChange(value);
  setSection('');
  setSearch('');
  setPage(null);
  setImportKind(null);
  setImportNotice('');
 }
 const packs=tab==='sticker'?stickerPacks(client,room,saved,selectedSticker):[];
 const selectedUrl=selectedSticker?.getContent().file?.url??selectedSticker?.getContent().url;
 const selectedPack=packs.find(item=>item.descriptor)??packs.find(item=>item.stickers.some(sticker=>sticker.url===selectedUrl));
 const term=query.trim();
 useEffect(()=>{
  if(tab!=='gif'||!term)return;
  const controller=new AbortController();
  const params=new URLSearchParams({limit:'20',q:term});
  if(request.cursor)params.set('pos',request.cursor);
  const timer=setTimeout(()=>{
   void fetch('/gif-proxy/search?'+params,{signal:controller.signal}).then(async response=>{
    if(!response.ok)throw Error();
    const payload=await response.json();
    const gifs=(Array.isArray(payload.results)?payload.results:[]).flatMap((item:Record<string,unknown>|null)=>{
     const url=proxyMedia(item?.url),previewUrl=proxyMedia(item?.previewUrl);
     return url&&previewUrl&&typeof item?.id==='string'?[{id:item.id,description:String(item.description??'GIF'),url,previewUrl}]:[];
    }) as Gif[];
    if(!controller.signal.aborted)setPage(previous=>({query:term,items:request.cursor&&previous?.query===term?[...new Map([...previous.items,...gifs].map(item=>[item.id,item])).values()]:gifs,next:typeof payload.next==='string'?payload.next:undefined}));
   }).catch(()=>{if(!controller.signal.aborted)setPage(previous=>({query:term,items:previous?.query===term?previous.items:[],error:true}))});
  },request.cursor?0:350);
  return ()=>{clearTimeout(timer);controller.abort()};
 },[tab,term,request]);
 useEffect(()=>{
  setDownloadError(false);
 },[tab,term]);

 async function chooseGif(gif:Gif){
  if(selecting)return;
  setSelecting(true);setDownloadError(false);
  try{
   const response=await fetch(gif.url,{signal:AbortSignal.timeout(20000)});
   if(!response.ok)throw Error();
   const blob=await response.blob();
   if(!/^image\/gif(?:;|$)/i.test(blob.type))throw Error();
   stageFile(new File([blob],(gif.description.trim()||gif.id).slice(0,100)+'.gif',{type:'image/gif'}),gif);close();
  }catch{setDownloadError(true)}
  finally{setSelecting(false)}
 }
 const matches=page?.query===term?page:null;
 const emoticons=saved.flatMap((pack,index)=>{
  const items=packImages(pack,'emoticon');
  return items.length?[{id:'emoji-pack-'+(pack.slug??index),name:pack.pack?.display_name??'Эмодзи',items}]:[];
 });
 const stickerIndex=new Map(packs.flatMap(pack=>pack.stickers.map(item=>[item.url,item] as const)));
 const findStickers=(urls:string[])=>urls.flatMap(url=>stickerIndex.get(url)??[]);
 const stickerSections=[
  {id:'favorites',name:'Избранное',icon:'bookmark' as const,items:findStickers(history.favorites)},
  {id:'recent-stickers',name:'Недавно отправленные',icon:'time' as const,items:findStickers(history.stickers)},
  ...packs.map(pack=>({id:'sticker-'+pack.key,name:pack.name,items:pack.stickers,icon:undefined})),
 ];
 const recentEmoji=history.emoji.flatMap(emoji=>emojiIndex.get(emoji)??[]);
 const standard=[{id:'recent-emoji',name:'Часто используемые',items:recentEmoji},...emojiGroups];
 const rail=tab==='emoji'?emoticons.map(pack=>({id:pack.id,name:pack.name,icon:undefined,art:pack.items[0].url})):
  stickerSections.filter(group=>group.items.length).map(group=>({id:group.id,name:group.name,icon:group.icon,art:group.icon?undefined:group.items[0]?.url}));
 const currentSection=section||(tab==='sticker'?rail[0]?.id:undefined);
 const searchLabel=tab==='emoji'?'Поиск эмодзи':tab==='sticker'?'Поиск стикеров':'Поиск GIF';
 const matchesTerm=(value:string)=>!term||value.toLocaleLowerCase().includes(term.toLocaleLowerCase());
 const pickEmoji=(emoji:string)=>{
  remember('emoji',items=>[emoji,...items.filter(item=>item!==emoji)].slice(0,21));
  insertEmoji(emoji);
 };
 useEffect(()=>{
  if(selectedPack&&scroll.current){
   const id='sticker-'+selectedPack.key;
   const target=Array.from(scroll.current.children).find(child=>(child as HTMLElement).dataset.section===id) as HTMLElement|undefined;
   if(target)scroll.current.scrollTop=target.offsetTop;
  }
 },[selectedSticker,selectedPack?.key]);
 function setSearch(value:string){
  if(value.trim()!==term)setPage(null);
  setQuery(value);setRequest({attempt:0});
  if(scroll.current)scroll.current.scrollTop=0;
 }
 async function addPack(kind:PackKind) {
  setImporting(true);setImportError('');setImportNotice('');
  try {
   const skipped=await importPack(client,importInput,kind);
   setImportKind(null);setImportInput('');
   setImportNotice(skipped?`Набор сохранён. Не загрузилось: ${skipped}.`:'Набор сохранён.');
  } catch(error) {
   setImportError(error instanceof Error?error.message:'Не удалось импортировать набор.');
  } finally {setImporting(false)}
 }

 return <section className="composer-media" aria-label="Медиапанель" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();close()}}}>
  <div className="media-picker-head">
   {tab!=='gif'&&<div className="media-picker-rail">
    <div className="media-picker-jumps" aria-label={tab==='emoji'?'Наборы эмодзи':'Разделы и наборы'}>{rail.map(item=><button type="button" className="media-picker-icon" key={item.id}
     title={item.name} aria-label={item.name} aria-current={currentSection===item.id?'true':undefined} onClick={()=>{
      setSearch('');setSection(item.id);
      requestAnimationFrame(()=>{
       const target=Array.from(scroll.current?.children??[]).find(child=>(child as HTMLElement).dataset.section===item.id) as HTMLElement|undefined;
       if(target&&scroll.current)scroll.current.scrollTop=target.offsetTop;
      });
     }}>{item.art?<Avatar name={item.name} mxc={item.art}/>:<Icon name={item.icon??'emoji'} size={17}/>}</button>)}</div>
    <button className="media-picker-icon media-picker-add" type="button" aria-label="Добавить набор" title={tab==='emoji'?'Импорт эмодзи из Telegram':'Импорт стикеров из Telegram'}
     disabled={importing} onClick={()=>{setImportKind(importKind===tab?null:tab);setImportInput('');setImportError('');setImportNotice('')}}><Icon name="plus" size={17}/></button>
   </div>}
   <div className="media-picker-search-row"><label className="media-picker-search"><Icon name="search" size={17}/><input ref={search} type="search"
    aria-label={searchLabel} placeholder={searchLabel} maxLength={100} value={query} onChange={event=>setSearch(event.target.value)}/></label>
    {tab==='gif'&&moods.map(([term,label,icon])=><button key={term} type="button" className="media-picker-icon media-picker-mood" title={label} aria-label={label}
      aria-pressed={query===term} onClick={()=>setSearch(query===term?'':term)}><Icon name={icon} size={16}/></button>)}
   </div>
   {importKind===tab&&<form className="pack-import" aria-busy={importing} onSubmit={event=>{event.preventDefault();void addPack(importKind)}}>
    <input required aria-label="Ссылка на набор Telegram" placeholder={tab==='emoji'?'t.me/addemoji/…':'t.me/addstickers/…'}
     autoComplete="off" disabled={importing} value={importInput} onChange={event=>setImportInput(event.target.value)}/>
    <button className="media-picker-icon" disabled={importing||!importInput.trim()} type="submit" aria-label="Добавить" title="Добавить"><Icon name="plus" size={18}/></button>
    <button className="media-picker-icon" disabled={importing} type="button" aria-label="Отмена" title="Отмена" onClick={()=>setImportKind(null)}><Icon name="close" size={18}/></button>
   </form>}
   {importKind===tab&&importing&&<p role="status" className="media-picker-status">Импортируем…</p>}
   {importKind===tab&&importError&&<p role="alert" className="media-picker-status">{importError}</p>}
   {importNotice&&tab!=='gif'&&<p role="status" className="media-picker-status">{importNotice}</p>}
  </div>
  <div className="media-picker-scroll" ref={scroll} onScroll={event=>{
   if(term)return;
   const viewport=event.currentTarget;
   const sections=Array.from(viewport.children).map(child=>child as HTMLElement);
   const active=sections.filter(child=>child.dataset.section&&child.offsetTop<=viewport.scrollTop+16).at(-1);
   if(active?.dataset.section)setSection(active.dataset.section);
  }}>
   {tab==='emoji'&&<>
    {standard.map(group=>({ ...group,items:group.items.filter(item=>matchesTerm(item.name)||matchesTerm(item.emoji)||matchesTerm(group.name)) })).filter(group=>group.items.length>0&&(!term||group.id!=='recent-emoji')).map(group=>
     <section data-section={group.id} key={group.id}><h3>{group.name}</h3><div className="media-picker-grid emoji-grid">{group.items.map((item,index)=><button type="button" key={index} aria-label={item.name} title={item.name} onMouseDown={event=>event.preventDefault()} onClick={()=>pickEmoji(item.emoji)}>{item.emoji}</button>)}</div></section>)}
    {emoticons.map(pack=>({...pack,items:pack.items.filter(item=>matchesTerm(item.name)||matchesTerm(item.shortcode)||matchesTerm(pack.name))})).filter(pack=>pack.items.length).map(pack=>
     <section data-section={pack.id} key={pack.id}><h3><MatrixEmoticon name="" mxc={pack.items[0].url}/>{pack.name}</h3><div className="media-picker-grid emoji-grid">{pack.items.map(item=><button type="button" key={item.shortcode} title={item.name} aria-label={item.name} onMouseDown={event=>event.preventDefault()} onClick={()=>insertEmoji(emojiToken(item.shortcode))}><MatrixEmoticon name={item.name} mxc={item.url}/></button>)}</div></section>)}
    {term&&!standard.slice(1).some(group=>group.items.some(item=>matchesTerm(item.name)||matchesTerm(item.emoji)||matchesTerm(group.name)))&&!emoticons.some(pack=>pack.items.some(item=>matchesTerm(item.name)||matchesTerm(item.shortcode)||matchesTerm(pack.name)))&&<p className="media-picker-status">Эмодзи не найдены</p>}
   </>}
   {tab==='sticker'&&<>
    {stickerSections.filter(group=>group.items.length&&(!term||!group.icon)).map(group=>({...group,items:group.items.filter(item=>matchesTerm(group.name)||matchesTerm(item.name))})).filter(group=>group.items.length).map(group=>
     <section data-section={group.id} key={group.id}><h3>{group.name}</h3><div className="media-picker-grid sticker-grid">{group.items.map((item,index)=>{
      const favorite=history.favorites.includes(item.url);
      return <div key={index} className="media-picker-sticker"><button type="button" title={item.name} aria-label={item.name} disabled={busy} onClick={()=>{
       sendSticker(item);
      }}><Avatar name={item.name} mxc={item.url}/></button>
      <button type="button" className="media-picker-favorite" title={favorite?'Убрать из избранного':'В избранное'} aria-label={(favorite?'Убрать из избранного: ':'В избранное: ')+item.name} aria-pressed={favorite} onClick={()=>remember('favorites',items=>favorite?items.filter(url=>url!==item.url):[item.url,...items].slice(0,100))}><Icon name="bookmark" size={13}/></button></div>;
     })}</div></section>)}
    {!packs.length&&<p className="media-picker-status">{selectedSticker?'Набор этого стикера недоступен':'Нет доступных наборов стикеров'}</p>}
    {term&&packs.length>0&&!packs.some(group=>group.stickers.some(item=>matchesTerm(group.name)||matchesTerm(item.name)))&&<p className="media-picker-status">Стикеры не найдены</p>}
   </>}
   {tab==='gif'&&<>
    {(term?(matches?.items.length?[{name:'Результаты',items:matches.items}]:[]):history.gifs.length?[{name:'Недавно отправленные',items:history.gifs}]:[]).map(group=>
     <section key={group.name}><h3>{group.name}</h3><div className="media-picker-grid gif-grid">{group.items.map(gif=><button type="button" disabled={selecting||busy} key={gif.id} onClick={()=>void chooseGif(gif)}><img alt={gif.description||'GIF'} loading="lazy" src={gif.previewUrl}/></button>)}</div></section>)}
    {!term&&!history.gifs.length&&<p className="media-picker-status">Тут появятся отправленные гифки</p>}
    {term&&(!matches?<p className="media-picker-status" role="status">Загружаем GIF…</p>:matches.error?<p className="media-picker-status" role="alert">Не удалось загрузить GIF <button type="button" onClick={()=>{setPage(null);setRequest(previous=>({attempt:previous.attempt+1}))}}>Повторить</button></p>:matches.items.length===0?<p className="media-picker-status">GIF не найдены</p>:null)}
    {term&&matches?.next&&<button type="button" disabled={request.cursor===matches.next} onClick={()=>setRequest(previous=>({attempt:previous.attempt+1,cursor:matches.next}))}>Ещё GIF</button>}
    {selecting&&<p role="status">Загружаем выбранную GIF…</p>}
    {downloadError&&<p role="alert">Не удалось загрузить GIF для отправки</p>}
   </>}
  </div>
  <div className="media-picker-foot">
   <button type="button" className="media-picker-icon" aria-label="Перейти к поиску" onClick={()=>search.current?.focus()}><Icon name="search" size={17}/></button>
   <div className="media-picker-tabs" role="group" aria-label="Тип медиа">{tabs.map(([value,label,icon],index)=><button type="button" key={value} aria-pressed={tab===value} onClick={()=>selectTab(value)} onKeyDown={event=>{
    if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
    event.preventDefault();
    const direction=event.key==='ArrowRight'?1:-1;
    const next=(index+direction+tabs.length)%tabs.length;
    selectTab(tabs[next][0]);
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
   }}><Icon name={icon} size={15}/>{label}</button>)}</div>
   <button type="button" className="media-picker-icon" aria-label="Удалить символ" disabled={tab!=='emoji'} onMouseDown={event=>event.preventDefault()} onClick={onBackspace}><Icon name="backspace" size={17}/></button>
  </div>
 </section>;
}
