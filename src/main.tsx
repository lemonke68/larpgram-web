import {ChatListResize,usePanelWidth} from './ChatListResize';
import {MusicPlayer} from './MusicPlayer';
import {useTransientScrollbars} from './scrollbars';
import React,{lazy,Suspense,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import * as sdk from 'matrix-js-sdk';
import {api,login,start,recover,logout,savedSession,waitForInitialSync,type Session} from './session';
import './style.css';
import {Icon} from './Icon';
import {ContextActions,contextKey,interactive,useLongPress,type ActionAnchor} from './ContextActions';
import {messageLinks} from './profileMedia';
import {VideoNote} from './VideoNote';
import {Avatar,AvatarProvider,MatrixEmoticon} from './Avatar';
import {Attachment,isSticker,isVideoNote,mediaKind,stickerPackField} from './Attachment';
import {ConversationDetails,type DetailsTarget} from './ConversationDetails';
import {directPeers,isBroadcastRoom,memberCountLabel,roomPresentation,userPresentation} from './roomPresentation';
import {ContactActivity,useContactActivity} from './ContactActivity';
import {VisualMessage} from './VisualMessage';
import {AccountForm} from './AccountForm';
import {UserDirectory} from './UserDirectory';
import {ProfileWorkspace} from './ProfileWorkspace';
import {useProfileNavigation} from './ProfileNavigation';
import {Button,Confirm,IconButton,PasswordInput} from './Controls';
import {albumPart} from './albums';
import {ComposerMedia,rememberPickerGif,rememberPickerSticker,type PickerGif,type MediaTab} from './ComposerMedia';
import {ComposerInput,type ComposerInputHandle} from './ComposerInput';
import {ReactionEmojiPicker} from './ReactionEmojiPicker';
import {ChannelSettings,ReactionMark} from './ChannelSettings';
import {assistantDefaults,configureChannelRoles} from './channelPermissions';
import {ChannelComments,PostCommentsButton} from './ChannelComments';
import {allowsReaction,canEditChannel,copyPostContent,discussionRoomId,forwardedField,observeChannelPosts,reactionPolicy} from './channels';
import {inlineEmotes,isMxc,packMessage,useSavedPacks,type ImagePack} from './imagePacks';
import {PendingAttachments,type PendingFile} from './PendingAttachments';
import {readDrafts,writeDrafts,type Drafts} from './drafts';
import {VoiceRecorder} from './VoiceRecorder';
import {useIncomingCall} from './useIncomingCall';
import {activeCall,intentFor,type CallIntent} from './callUtils';
const CallOverlay=lazy(()=>import('./Call').then(m=>({default:m.CallOverlay})));
function readTheme(){
 try {
  return localStorage.getItem('larpgram-theme')==='light'?'light':'dark';
 } catch {
  return 'dark';
 }
}
const quickReactions=['👍','❤️','🔥','😂','👏','😢'];
const fastReaction='❤️';
const messageDay = new Intl.DateTimeFormat('ru', {dateStyle:'long'});
const messageTime = new Intl.DateTimeFormat('ru', {hour:'2-digit',minute:'2-digit'});
const singleUnicodeEmoji=/^(?:[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|\u{1F3F4}[\u{E0061}-\u{E007A}]+\u{E007F}|(?:\p{Emoji_Presentation}|\p{Emoji}\uFE0F)\uFE0F?\p{Emoji_Modifier}?(?:\u200D(?:\p{Emoji_Presentation}|\p{Emoji}\uFE0F)\uFE0F?\p{Emoji_Modifier}?)*)$/u;
const previewDate = new Intl.DateTimeFormat('ru', {day:'numeric',month:'short'});

function roomTime(timestamp:number){
 const date=new Date(timestamp);
 return date.toDateString()===new Date().toDateString()?messageTime.format(date):previewDate.format(date);
}

function isMessage(event:sdk.MatrixEvent){
 return event.getRelation()?.rel_type!==sdk.RelationType.Replace&&(event.getType()===sdk.EventType.RoomMessage||event.getType()==='m.sticker'||event.isDecryptionFailure());
}

function messageBody(event:sdk.MatrixEvent):string{
 if(event.isDecryptionFailure())return 'Сообщение пока не расшифровано';
 if(event.isRedacted())return 'Сообщение удалено';
 const body=event.getContent().body;
 if(typeof body!=='string')return 'Вложение';
 if(isVideoNote(event))return 'Видеосообщение';
 return event.replyEventId ? body.replace(/^(?:> [^\n]*\n)+\n/,'') : body;
}

function isVisualAttachment(event:sdk.MatrixEvent,kind=mediaKind(event)){
 return (kind==='image'||kind==='video')&&!isSticker(event)&&!isVideoNote(event);
}

function roomPreview(room:sdk.Room,direct:boolean){
 const events=room.getLiveTimeline().getEvents();
 let index=events.length-1;
 while(index>=0&&!isMessage(events[index]))index--;
 const event=events[index];
 if(!event)return 'Нет сообщений';
 if(event.isDecryptionFailure())return 'Зашифрованное сообщение';
 if(event.isRedacted())return 'Сообщение удалено';
 const content=event.getContent();
 const names:Record<string,string>={'m.image':'Фото','m.video':'Видео','m.audio':'Аудиосообщение','m.file':'Файл'};
 const body=isSticker(event)?'Стикер':names[content.msgtype??'']||messageBody(event).trim()||'Вложение';
 const sender=event.getSender();
 const name=sender&&!direct&&!isBroadcastRoom(room)?room.getMember(sender)?.name:null;
 return name?`${name}: ${body}`:body;
}

type MessageAction = 'edit'|'delete'|'forward';
type TimelineAction = MessageAction|'pin'|'copy'|'copy-link';

function visibleMessageAnchor(viewport:HTMLDivElement){
 const rows=viewport.querySelectorAll<HTMLElement>('.message-list > .message-row:not([hidden])');
 const {top,bottom}=viewport.getBoundingClientRect();
 // Find the first row that starts in view. Use a partial row when it fills the viewport.
 let first=0,last=rows.length;
 while(first<last){
  const middle=Math.floor((first+last)/2);
  if(rows[middle].getBoundingClientRect().top<top)first=middle+1;
  else last=middle;
 }
 const next=rows[first];
 const row=next&&next.getBoundingClientRect().top<bottom?next:rows[first-1];
 return row?{row,offset:row.getBoundingClientRect().top-top}:null;
}

function Timeline({room,client,userId,status,onReply,onAction,onReact,onStickerPack,onRetry,busy,searchOpen,setSearchOpen,closeSearch,onProfile,jumpRequest,savedPacks,openComments}:{
 room:sdk.Room|null; client:sdk.MatrixClient|null; userId:string; status:string; onStickerPack:(event:sdk.MatrixEvent)=>void;
 onReply:(event:sdk.MatrixEvent)=>void; onAction:(kind:TimelineAction,event:sdk.MatrixEvent)=>void;
 onReact:(id:string,key:string,ownReaction?:string)=>void; onRetry:(event:sdk.MatrixEvent)=>void; busy:boolean; searchOpen:boolean; setSearchOpen:(open:boolean)=>void; closeSearch:()=>void; onProfile:(id:string,trigger:HTMLElement)=>void; jumpRequest:{id:string}|null; savedPacks:ImagePack[]; openComments:(post:sdk.MatrixEvent,trigger:HTMLButtonElement)=>void;
}){
 const scroll = useRef<HTMLDivElement>(null);
 const followLatest = useRef(true);
 const adjustedScrollTop = useRef<number|null>(null);
 const readingAnchor = useRef<ReturnType<typeof visibleMessageAnchor>>(null);
 function scrollToLatest(viewport:HTMLDivElement){
  viewport.scrollTop=viewport.scrollHeight;
  adjustedScrollTop.current=viewport.scrollTop;
 }
 function preserveScroll(viewport:HTMLDivElement){
  if(!viewport.clientHeight)return;
  if(followLatest.current){scrollToLatest(viewport);return}
  const anchor=readingAnchor.current;
  if(!anchor||anchor.row.hidden||!viewport.contains(anchor.row)){
   readingAnchor.current=visibleMessageAnchor(viewport);
   return;
  }
  const delta=anchor.row.getBoundingClientRect().top-viewport.getBoundingClientRect().top-anchor.offset;
  if(Math.abs(delta)>=1){
   viewport.scrollTop+=delta;
   adjustedScrollTop.current=viewport.scrollTop;
  }
 }
 useEffect(()=>{
  const viewport=scroll.current;
  const list=viewport?.firstElementChild;
  if(!viewport||!list)return;
  const observer=new ResizeObserver(()=>preserveScroll(viewport));
  observer.observe(list);observer.observe(viewport);
  const observeRow=(node:Node)=>{if(node instanceof HTMLElement&&node.classList.contains('message-row'))observer.observe(node)};
  for(const row of list.children)observeRow(row);
  // Two rows can resize in opposite directions without changing the list height.
  const mutations=new MutationObserver(records=>{
   for(const record of records){
    for(const node of record.removedNodes)if(node instanceof Element)observer.unobserve(node);
    for(const node of record.addedNodes)observeRow(node);
   }
  });
  mutations.observe(list,{childList:true});
  return ()=>{mutations.disconnect();observer.disconnect()};
 },[]);
 const pending = useRef(false);
 const [limit,setLimit] = useState(100);
 const [context,setContext]=useState<sdk.EventTimeline|null>(null);
 const [jumpError,setJumpError]=useState(false);
 const [jumping,setJumping]=useState(false);
 const jumpSequence=useRef(0);
 const lastJump=useRef<typeof jumpRequest>(null);
 const initialRead=useRef<{id:string|null}|null>(null);
 if(room&&!initialRead.current)initialRead.current={id:room.getEventReadUpTo(userId)};

 const [search,setSearch] = useState('');
 const [selected,setSelected] = useState<{id:string;focus?:boolean}|null>(null);
 const [openMenu,setOpenMenu]=useState<(ActionAnchor&{id:string})|null>(null);
 const longPress=useLongPress();
 const [expandedReactions,setExpandedReactions]=useState(false);
 const [atLatest,setAtLatest] = useState(true);
 const [loading,setLoading] = useState(false);
 const [loadError,setLoadError] = useState(false);
 const source=context??room?.getLiveTimeline();
 const messages=source?.getEvents().filter(event=>isMessage(event)&&!client?.isUserIgnored(event.getSender()??''))??[];
 const readIndex=messages.findIndex(event=>event.getId()===initialRead.current?.id);
 const firstUnread=readIndex>=0?messages.slice(readIndex+1).find(event=>event.getSender()!==userId):undefined;
 const events = messages.slice(-limit);
 const privateChat=!!client&&!!room&&!!roomPresentation(client,room,directPeers(client)).peer;
 const broadcast=!!room&&isBroadcastRoom(room);
 const policy=broadcast?reactionPolicy(room):{mode:'all' as const,keys:[]};
 const quickKeys=policy.mode==='selected'?[...policy.keys].slice(0,6):quickReactions;
 const hoverReaction=allowsReaction(policy,fastReaction)?fastReaction:quickKeys.find(key=>allowsReaction(policy,key));
 const albumRuns=new Map<sdk.MatrixEvent,sdk.MatrixEvent[]>();
 for(let index=0;index<events.length;index++){
  const first=events[index];
  const album=albumPart(first);
  if(!album||isSticker(first)||!mediaKind(first))continue;
  const items=[first];
  while(index+1<events.length){
   const next=events[index+1];
   if(isSticker(next)||next.getSender()!==first.getSender()||albumPart(next)?.id!==album.id||!mediaKind(next))break;
   items.push(next);
   index++;
  }
  if(items.length>1)for(const item of items)albumRuns.set(item,items);
 }
 const latest = events.at(-1);
 const byId=new Map(messages.map(event=>[event.getId(),event]));
 const query=search.trim().toLocaleLowerCase();
 const matches=query ? messages.filter(event=>{
  const body=messageBody(event);
  return !event.isRedacted()&&!event.isDecryptionFailure()&&
   typeof body==='string'&&body.toLocaleLowerCase().includes(query);
 }).reverse() : [];
 const canFetch=context?!!context.getPaginationToken(sdk.Direction.Backward):!!room?.oldState.paginationToken;
 const hasEarlier = messages.length>limit || canFetch;

 useLayoutEffect(()=>{
  const list=scroll.current;
  if(!list?.clientHeight)return;
  preserveScroll(list);
  if(followLatest.current)setAtLatest(true);
 },[latest,limit,loading,loadError]);

 useLayoutEffect(()=>{
  const list=scroll.current;
  if(!selected||!list?.clientHeight)return;
  const target=Array.from(list.querySelectorAll<HTMLElement>('[data-event-id]'))
   .find(element=>element.dataset.eventId===selected.id);
  if(!target)return;
  const offset=target.getBoundingClientRect().top-list.getBoundingClientRect().top;
  list.scrollTop+=offset-(list.clientHeight-target.offsetHeight)/2;
  if(selected.focus)(target.hasAttribute('tabindex')?target:list).focus({preventScroll:true});
  const nearBottom=list.scrollHeight-list.scrollTop-list.clientHeight<72;
  followLatest.current=nearBottom;
  readingAnchor.current=nearBottom?null:visibleMessageAnchor(list);
  adjustedScrollTop.current=list.scrollTop;
  setAtLatest(nearBottom);
 },[selected]);

 async function jumpById(id:string){
  const loaded=byId.get(id);
  if(loaded){jumpTo(loaded);return}
  if(!client||!room)return;
  const sequence=++jumpSequence.current;
  setJumping(true);
  setJumpError(false);
  try{
   const live=room.getLiveTimeline();
   const target=await client.getEventTimeline(room.getUnfilteredTimelineSet(),id);
   if(sequence!==jumpSequence.current)return;
   const event=target?.getEvents().find(candidate=>candidate.getId()===id);
   if(!target||!event)throw Error('Сообщение недоступно');
   if(event.isEncrypted())await client.decryptEventIfNeeded(event);
   if(sequence!==jumpSequence.current)return;
   readingAnchor.current=null;
   followLatest.current=false;
   setContext(target===live?null:target);
   setLimit(Math.max(100,target.getEvents().length-target.getEvents().indexOf(event)));
   setSelected({id});
   setSearchOpen(false);
   setAtLatest(false);
  }catch{if(sequence===jumpSequence.current)setJumpError(true)}
  finally{if(sequence===jumpSequence.current)setJumping(false)}
 }

 useEffect(()=>{
  if(!jumpRequest||lastJump.current===jumpRequest)return;
  lastJump.current=jumpRequest;
  void jumpById(jumpRequest.id);
 },[jumpRequest]);

 function jumpTo(event:sdk.MatrixEvent,focus=false){
  const id=event.getId();
  if(!id)return;
  jumpSequence.current++;
  setJumping(false);setJumpError(false);
  readingAnchor.current=null;
  followLatest.current=false;
  setLimit(current=>Math.max(current,messages.length-messages.indexOf(event)));
  setSelected({id,focus});
  setSearchOpen(false);
 }

 async function loadEarlier(){
  const list=scroll.current;
  if(!room||!client||!list||!hasEarlier||pending.current||jumping)return;
  pending.current=true;
  setLoading(true);
  setLoadError(false);
  try{
   if(messages.length<=limit&&canFetch){
    if(context)await client.paginateEventTimeline(context,{backwards:true,limit:50});
    else await client.scrollback(room,50);
   }
   setLimit(current=>current+50);
  }catch{
   setLoadError(true);
  }finally{
   pending.current=false;
   setLoading(false);
  }
 }

 const pinnedState=room?.currentState.getStateEvents(sdk.EventType.RoomPinnedEvents,'')?.getContent().pinned;
 const pins=Array.isArray(pinnedState)?pinnedState.filter((id):id is string=>typeof id==='string'):[];
 const [pinIndex,setPinIndex]=useState(0);
 const pinId=pins.at(-(pinIndex%Math.max(1,pins.length))-1);
 const pinned=pinId ? byId.get(pinId) : undefined;

 // A short timeline may have no scrollbar. Keep filling it until it can scroll.
 useEffect(()=>{
  const list=scroll.current;
  if(list?.clientHeight&&list.scrollTop<=80&&!loadError){
   void loadEarlier();
  }
 });

 return <>
 {room&&(!atLatest||context)&&<div className="chat-history-tools">
  <button className="icon-button" type="button" aria-label="К последним сообщениям" title="К последним сообщениям" onClick={()=>{
   const list=scroll.current;
   if(!list)return;
   followLatest.current=true;
   readingAnchor.current=null;
   setSelected(null);
   jumpSequence.current++;
   setJumping(false);setJumpError(false);
   if(context){setContext(null);setLimit(100)}
   scrollToLatest(list);
   setAtLatest(true);
  }}><Icon name="down"/></button>
 </div>}
 {pinId&&<div className="pinned-banner glass">
  <Icon name="pin"/>
  <div className="pinned-copy">
   <strong>Закреплённое сообщение{pins.length>1&&` · ${pinIndex%pins.length+1}/${pins.length}`}</strong>
   <button type="button" onClick={()=>void jumpById(pinId)}>{pinned?`${room?.getMember(pinned.getSender()??'')?.name??pinned.getSender()??''}: ${messageBody(pinned)}`:'Перейти к закрепу'}</button>
  </div>
  {pins.length>1&&<button type="button" className="icon-button" aria-label="Следующее закреплённое сообщение" title="Следующее закреплённое сообщение" onClick={()=>setPinIndex(current=>(current+1)%pins.length)}><Icon name="down"/></button>}
 </div>}
 {jumping&&<small className="jump-status" role="status">Открываем сообщение…</small>}
 {jumpError&&<small className="jump-status" role="alert">Не удалось открыть сообщение</small>}
 {searchOpen&&<section id="chat-search" className="chat-search" aria-label="Поиск по загруженной истории"
  onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();closeSearch()}}}>
  <div className="chat-search-field">
   <Icon name="search" size={18}/>
   <input autoFocus type="search" aria-label="Поиск по загруженной истории" placeholder="Поиск по загруженной истории"
    value={search} onChange={event=>setSearch(event.target.value)}/>
   <Button variant="plain" className="chat-search-close" aria-label="Закрыть поиск" onClick={closeSearch}>Закрыть</Button>
  </div>
  {query&&<div className="chat-search-results">
   {matches.length>100&&<small>Показаны 100 последних совпадений из {matches.length}</small>}
   {matches.length===0&&<p role="status">В загруженной истории совпадений нет</p>}
   {matches.slice(0,100).map(event=><button type="button" key={event.getId()} className="search-hit" onClick={()=>jumpTo(event,true)}>
    {client&&event.getSender()&&<Avatar {...userPresentation(client,room,event.getSender()!)}/>}
    <span className="search-hit-body"><span>{messageBody(event)}</span>
    <small>{messageDay.format(event.getTs())} · {messageTime.format(event.getTs())}</small></span>
   </button>)}
  </div>}
 </section>}
 <div ref={scroll} className="timeline" tabIndex={0} aria-label="История сообщений" onScroll={event=>{
  longPress.cancel();
  const viewport=event.currentTarget;
  const {scrollTop,scrollHeight,clientHeight}=viewport;
  if(clientHeight===0)return;
  if(scrollTop!==adjustedScrollTop.current){
   followLatest.current=scrollHeight-scrollTop-clientHeight<72;
   readingAnchor.current=followLatest.current?null:visibleMessageAnchor(viewport);
   setAtLatest(followLatest.current);
  }
  adjustedScrollTop.current=null;
  if(scrollTop<=80&&!loadError)void loadEarlier();
 }}>
 <div className="message-list">
 {(loading||loadError)&&<div className="history-controls">
  {loading&&<span role="status">Загружаем историю…</span>}
  {loadError&&<>
   <p role="alert">Не удалось загрузить историю.</p>
   <button type="button" onClick={loadEarlier}>Повторить</button>
  </>}
 </div>}
 {events.length===0&&<div className="empty-chat" role="status">
  <span className="empty-chat-icon"><Icon name={room?'chat':'chatBrand'} size={30}/></span>
  <p>{room?(hasEarlier?'В загруженной истории нет сообщений':'В чате пока нет сообщений'):client?'Выберите чат':status}</p>
 </div>}
 {client&&events.map((event,index)=>{
  const sender=event.getSender();
  const own=sender===userId;
  const member=sender ? room?.getMember(sender) : null;
  const name=member?.name||sender||'';
  const day=messageDay.format(event.getTs());
  const previous=events[index-1];
  const grouped=!broadcast&&event!==firstUnread&&previous?.getSender()===sender&&messageDay.format(previous.getTs())===day&&event.getTs()-previous.getTs()<300000;
  const content=event.getContent();
  const id=event.getId();
  const attachmentKind=mediaKind(event);
  const sticker=isSticker(event)&&!event.isRedacted();
  const canActOn=(target:sdk.MatrixEvent)=>room?.getMyMembership()==='join'&&!target.status&&!target.isRedacted()&&!target.isDecryptionFailure();
  const canAct=!!id&&canActOn(event);
  const isText=content.msgtype===sdk.MsgType.Text;
  const reactions=id ? room?.getUnfilteredTimelineSet().relations
   .getChildEventsForEvent(id,sdk.RelationType.Annotation,sdk.EventType.Reaction)?.getRelations() ?? [] : [];
  const album=albumPart(event);
  const albumItems=albumRuns.get(event);
  const paired=!!albumItems;
  const albumLead=albumItems?.[0]===event;
  const circle=attachmentKind==='video'&&isVideoNote(event);
  const visualAlbum=!!albumItems?.every(item=>isVisualAttachment(item));
  const albumTail=visualAlbum&&!albumLead;
  const visual=visualAlbum&&albumLead||!paired&&isVisualAttachment(event,attachmentKind);
  const original=event.replyEventId ? byId.get(event.replyEventId)??room?.findEventById(event.replyEventId) : undefined;
  const originalSender=original?.getSender();
  const stampEvent=visualAlbum&&albumLead?albumItems?.at(-1)??event:event;
  const stampId=stampEvent.getId();
  const sent=own&&(visualAlbum?albumItems?.every(item=>!item.status):!event.status);
  const read=sent&&stampId&&room?.getJoinedMembers().some(person=>person.userId!==userId&&room.hasUserReadEvent(person.userId,stampId));
  const canDelete=room?.currentState.maySendRedactionForEvent(event,userId);
  const canPin=room?.currentState.maySendStateEvent(sdk.EventType.RoomPinnedEvents,userId);
  const showReactionAvatars=!!room&&!broadcast&&(privateChat||reactions.length<=3);
  const reactionKeys=[...new Set(reactions.map(reaction=>reaction.getRelation()?.key).filter((key):key is string=>typeof key==='string'))];
  const canReply=room?.currentState.maySendEvent(sdk.EventType.RoomMessage,userId);
  const canReact=room?.currentState.maySendEvent(sdk.EventType.Reaction,userId);
  const openActions=(anchor:ActionAnchor,targetId=id)=>{if(targetId){setExpandedReactions(false);setOpenMenu({...anchor,id:targetId})}};
  function actionTarget(element:EventTarget|null){
   const tile=element instanceof Element?element.closest<HTMLElement>('.visual-message-item[data-event-id]'):null;
   return {tile,target:albumItems?.find(item=>item.getId()===tile?.dataset.eventId)??event};
  }
  const ownReaction=(key:string)=>reactions.find(reaction=>reaction.getRelation()?.key===key&&reaction.getSender()===userId);
  const react=(key:string)=>{
   const mine=ownReaction(key);
   if(id&&!busy&&(mine||canReact&&allowsReaction(policy,key))&&(!mine||mine.getId()&&!mine.status))onReact(id,key,mine?.getId());
  };
  const selectedText=()=>!!window.getSelection()?.toString();
  const plainBody=messageBody(event);
  const comparableBody=visual?plainBody:content.body;
  const showBody=!sticker&&(!attachmentKind||!!content.filename&&comparableBody!==content.filename)&&
   (!album||!String(comparableBody).startsWith('larpgram-album-'))&&(!visual||typeof content.body==='string'&&!!plainBody.trim());
  const links=showBody&&(isText||visual)?messageLinks(event):[];
  const author=!broadcast&&!own&&!grouped&&name&&!privateChat?<strong className="message-sender">{name}</strong>:null;
  const sourceName=content[forwardedField]?.name;
  const forwarded=typeof sourceName==='string'&&sourceName.trim()?<small className="channel-forwarded-label">Переслано от {sourceName}</small>:null;
  const quote=event.replyEventId&&!event.isRedacted()?<button type="button" className="message-quote" onClick={()=>void jumpById(event.replyEventId!)}>
   {originalSender&&<strong>{room?.getMember(originalSender)?.name??originalSender}</strong>}
   <span>{original?messageBody(original):'Перейти к исходному сообщению'}</span>
  </button>:null;
  const bodyParts=showBody&&isText&&!event.isRedacted()&&content.format==='org.matrix.custom.html'?inlineEmotes(content.formatted_body):null;
  const standaloneEmoji=showBody&&isText&&!attachmentKind&&!event.isRedacted()&&
   (bodyParts?bodyParts.filter(part=>typeof part!=='string'||part.trim()).length===1:singleUnicodeEmoji.test(plainBody.trim()));
  const renderLinks=(value:string)=>links.length?value.split(/(https?:\/\/[^\s<>"']+)/gi).map((part,index)=>{
   const url=links.find(link=>part.startsWith(link)&&part.replace(/[),.!?;\]]+$/,'')===link);
   return url?<React.Fragment key={index}><a href={url} target="_blank" rel="noreferrer">{url}</a>{part.slice(url.length)}</React.Fragment>:part;
  }):value;
  const body=showBody?<p>{bodyParts?bodyParts.map((part,index)=>typeof part==='string'?
   <React.Fragment key={index}>{renderLinks(part)}</React.Fragment>:<MatrixEmoticon key={index} name={part.name} mxc={part.url}/>):renderLinks(plainBody)}</p>:null;
  const receiptCount=broadcast&&stampId?room?.getReceiptsForEvent(stampEvent).filter(receipt=>receipt.type==='m.read').length:0;
  const stamp=<small className="message-stamp" data-edited={!!event.replacingEventId()}>{event.replacingEventId()&&'изменено · '}{receiptCount? <span className="channel-receipt-count" aria-label={`Квитанции прочтения: ${receiptCount}`} title="Квитанции прочтения"><Icon name="eye" size={13}/>{receiptCount}</span>:null}{messageTime.format(stampEvent.getTs())}{sent&&!broadcast&&<span aria-label={read?'Прочитано':'Отправлено'} title={read?'Прочитано':'Отправлено'}> <Icon name={read?'checks':'check'}/></span>}</small>;
  const emptyAlbumTail=albumTail&&!author&&!quote&&!body&&!reactionKeys.length&&!event.status;
  return <React.Fragment key={event.getId()}>
   {(!previous||messageDay.format(previous.getTs())!==day)&&<div className="message-day">{day}</div>}
   {event===firstUnread&&<div className="message-day unread-divider">Непрочитанные</div>}
   <div className={own&&!broadcast?'message-row mine':'message-row'} data-channel-post={broadcast} hidden={emptyAlbumTail} data-grouped={grouped} data-album={paired?album?.id:undefined}
    onMouseDown={mouse=>{
     if(canAct&&canReply&&!busy&&mouse.button===0&&mouse.detail===2&&!interactive(mouse.target)&&mouse.target instanceof Node&&mouse.currentTarget.contains(mouse.target))mouse.preventDefault();
    }}
    onDoubleClick={click=>{
     if(click.defaultPrevented||!canAct||!canReply||busy||interactive(click.target)||!(click.target instanceof Element)||!click.currentTarget.contains(click.target))return;
     const bubble=click.currentTarget.querySelector('article')?.getBoundingClientRect();
     if(!bubble||click.clientY<bubble.top||click.clientY>=bubble.bottom)return;
     const {target}=actionTarget(click.target);
     if(canActOn(target))onReply(target);
    }}>
    {!broadcast&&!own&&sender&&(grouped?<span className="avatar-space" aria-hidden="true"/>:
     <button className="sender-avatar" type="button" aria-label={`Профиль ${name}`} onClick={event=>onProfile(sender,event.currentTarget)}>
      <Avatar {...userPresentation(client,room,sender)}/>
     </button>)}
   <article data-event-id={albumTail?undefined:id} data-search-target={!albumTail&&!!selected&&selected.id===id} className={own&&!broadcast?'own':''} data-sticker={sticker} data-circle={circle} data-visual-media={visual} data-text={isText&&!attachmentKind&&!standaloneEmoji} data-standalone-emoji={standaloneEmoji} data-album-part={paired&&!albumLead}
    tabIndex={canAct?0:undefined} aria-keyshortcuts={canAct?'ContextMenu Shift+F10':undefined}
    onKeyDown={key=>{
     if(!canAct||!contextKey(key)||key.defaultPrevented||!(key.target instanceof Element)||!key.currentTarget.contains(key.target)||key.target.closest('a,input,textarea,select,audio,video'))return;
     const {tile,target}=actionTarget(key.target);
     if(!canActOn(target))return;
     key.preventDefault();
     const trigger=tile??key.currentTarget,rect=trigger.getBoundingClientRect();
     openActions({trigger,x:rect.left+12,y:rect.top+20},target.getId());
    }}
    onContextMenu={menu=>{
     if(!canAct||menu.defaultPrevented||selectedText()||!(menu.target instanceof Element)||!menu.currentTarget.contains(menu.target)||menu.target.closest('a,input,textarea,select,audio,video'))return;
     const {tile,target}=actionTarget(menu.target);
     if(!canActOn(target))return;
     menu.preventDefault();
     openActions({trigger:tile??menu.currentTarget,x:menu.clientX,y:menu.clientY},target.getId());
    }}
    onPointerDown={pointer=>{if(canAct)longPress.start(pointer,openActions)}}
    onPointerMove={longPress.move} onPointerUp={longPress.cancel} onPointerCancel={longPress.cancel}
    >
    {visual?<VisualMessage client={client} items={albumLead?albumItems!:[event]} header={author||forwarded||quote?<>{author}{forwarded}{quote}</>:null}
     caption={body} stamp={stamp} selectedId={selected?.id}/>:<>
     {author}{forwarded}{quote}{body}
     {albumLead?<div className="album-grid">{albumItems!.map(item=><Attachment key={item.getId()} event={item} client={client}/>)}</div>:
      !paired&&attachmentKind&&<Attachment event={event} client={client} openStickerPack={sticker?()=>onStickerPack(event):undefined}/>}
    </>}
    <div className="message-meta" data-hide-empty={visual||albumTail}>
     <div className="message-meta-actions">
     {canAct&&id&&(()=>{
      function choose(action:()=>void){
       openMenu?.trigger.focus({preventScroll:true});
       setOpenMenu(null);
       action();
      }
      return <>
       {reactionKeys.map(key=>{
        const matching=reactions.filter(reaction=>reaction.getRelation()?.key===key);
        const mine=matching.some(reaction=>reaction.getSender()===userId);
        const senders=[...new Set(matching.map(reaction=>reaction.getSender()).filter((id):id is string=>!!id))];
        return <button key={key} className="reaction-chip" type="button" disabled={busy||!mine&&(!canReact||!allowsReaction(policy,key))}
         aria-pressed={mine} aria-label={`Реакция ${key}, ${matching.length}`} onClick={()=>react(key)}><span aria-hidden="true">{isMxc(key)?<MatrixEmoticon name="☺" mxc={key}/>:key}</span>{showReactionAvatars&&senders.length>0?<span className="reaction-avatars">{senders.map(id=><Avatar key={id} {...userPresentation(client,room,id)}/>)}</span>:<span>{matching.length}</span>}</button>;
       })}
       {openMenu?.id===id&&<ContextActions key={expandedReactions?'emoji':'actions'} anchor={openMenu} close={()=>setOpenMenu(null)} label="Действия с сообщением">
         {canReact&&policy.mode!=='off'&&expandedReactions?<ReactionEmojiPicker allowed={policy.mode==='selected'?policy.keys:undefined} packs={savedPacks} disabled={busy} pressed={key=>!!ownReaction(key)}
          onSelect={key=>choose(()=>react(key))} onBack={()=>setExpandedReactions(false)}/>:<>
         {canReply&&<button type="button" onClick={()=>choose(()=>onReply(event))}><Icon name="reply"/>Ответить</button>}
         {canReact&&policy.mode!=='off'&&<div className="reaction-options" aria-label="Реакции">{quickKeys.map(key=><button key={key} type="button" disabled={busy} aria-label={`Реакция ${key}`} aria-pressed={!!ownReaction(key)} onClick={()=>choose(()=>react(key))}><ReactionMark value={key}/></button>)}<button className="expand-reactions" type="button" aria-expanded={false} aria-label="Ещё реакции" onClick={()=>setExpandedReactions(true)}><Icon name="down"/></button></div>}
         <button type="button" onClick={()=>choose(()=>onAction('copy',event))}><Icon name="copy"/>Копировать текст</button>
         {event.replyEventId&&<button type="button" onClick={()=>choose(()=>void jumpById(event.replyEventId!))}><Icon name="reply"/>К оригиналу</button>}
         {canPin&&<button type="button" disabled={busy} onClick={()=>choose(()=>onAction('pin',event))}><Icon name={pins.includes(id)?'unpin':'pin'}/>{pins.includes(id)?'Открепить':'Закрепить сообщение'}</button>}
         {broadcast&&<button type="button" onClick={()=>choose(()=>onAction('copy-link',event))}><Icon name="link"/>Скопировать ссылку на пост</button>}
         {(isText||broadcast)&&<button type="button" disabled={busy} onClick={()=>choose(()=>onAction('forward',event))}><Icon name="forward"/>Переслать</button>}
         {canReply&&own&&isText&&<button type="button" disabled={busy} onClick={()=>choose(()=>onAction('edit',event))}><Icon name="edit"/>Изменить</button>}
         {canDelete&&<button className="danger-action" type="button" disabled={busy} onClick={()=>choose(()=>onAction('delete',event))}><Icon name="trash"/>Удалить</button>}
         </>}
       </ContextActions>}
      </>;
     })()}
     {event.status===sdk.EventStatus.NOT_SENT&&<button type="button" disabled={busy} onClick={()=>onRetry(event)}>Повторить отправку</button>}
     {event.isSending()&&event.status!==sdk.EventStatus.NOT_SENT&&<small><Icon name="time" size={14}/> Отправляется…</small>}
     </div>
     {!visual&&!albumTail&&stamp}
    </div>
   {broadcast&&!albumTail&&canAct&&room&&<PostCommentsButton client={client} channel={room} post={event} open={openComments}/>}
   {broadcast&&!albumTail&&canAct&&<button className="channel-forward" type="button" aria-label="Переслать пост" onClick={()=>onAction('forward',event)}><Icon name="forward" size={18}/></button>}
   {canAct&&canReact&&hoverReaction&&(!own||broadcast)&&!albumTail&&<button className="message-quick-reaction" type="button" disabled={busy}
    aria-label={`Быстрая реакция: ${hoverReaction}`} aria-pressed={!!ownReaction(hoverReaction)} onClick={()=>react(hoverReaction)}><ReactionMark value={hoverReaction}/></button>}
   </article>
   </div>
  </React.Fragment>;
 })}
 </div>
 </div>
 </>;
}

function App(){
 useTransientScrollbars();
 const chatList=usePanelWidth();
 const [searchOpen,setSearchOpen]=useState(false);
 const [attachments,setAttachments]=useState<Record<string,PendingFile[]>>({});
 const [uploading,setUploading]=useState(false);
 const [fileDrag,setFileDrag]=useState(false);
 function addFiles(id:string,files:File[],pickerGif?:PickerGif){
  if(!id||!files.length)return;
  const media=files.filter(file=>/^(image|video)\//.test(file.type));
  const albumId=media.length>=2&&media.length<=999?crypto.randomUUID().slice(0,8):null;
  let index=0;
  const items=files.map(file=>({
   file,id:crypto.randomUUID(),caption:'',pickerGif,
   album:albumId&&media.includes(file)?{id:albumId,index:++index,count:media.length}:undefined,
  }));
  setAttachments(current=>({...current,[id]:[...(current[id]??[]),...items]}));
 }
 const [emojiOpen,setEmojiOpen]=useState(false);
 const [mediaTab,setMediaTab]=useState<MediaTab>('emoji');
 const [selectedSticker,setSelectedSticker]=useState<sdk.MatrixEvent>();
 const [videoRoom,setVideoRoom]=useState('');
 const [recordMode,setRecordMode]=useState<'voice'|'video'>('voice');
 const profile=useProfileNavigation();
 const view=profile.page?'profile':'chats';
 const [authMode,setAuthMode]=useState<'login'|'register'|'reset'>('login');
 const [authNotice,setAuthNotice]=useState('');
 const [roomFilter,setRoomFilter]=useState<'all'|'archive'>('all');
 const [roomDetails,setRoomDetails]=useState<DetailsTarget|null>(null);
 const detailsTrigger=useRef<HTMLElement|null>(null);
 const headerIdentity=useRef<HTMLButtonElement>(null);
 const backToChats=useRef<HTMLButtonElement>(null);
 const chatSearchToggle=useRef<HTMLButtonElement>(null);
 const railSearch=useRef<HTMLInputElement>(null);
 const [jumpRequest,setJumpRequest]=useState<{id:string}|null>(null);
 function closeSearch(){
  setSearchOpen(false);
  chatSearchToggle.current?.focus({preventScroll:true});
 }
 function openDetails(target:DetailsTarget,trigger?:HTMLElement){
  if(trigger)detailsTrigger.current=trigger;
  setRoomDetails(target);
 }
 function closeDetails(){
  setRoomDetails(null);
  requestAnimationFrame(()=>{
   const trigger=detailsTrigger.current;
   (trigger?.isConnected?trigger:headerIdentity.current)?.focus({preventScroll:true});
  });
 }
 const [query,setQuery]=useState('');
 const [folder,setFolder]=useState('');
 const [roomMenu,setRoomMenu]=useState<(ActionAnchor&{id:string;fromHeader?:true})|null>(null);
 const [blockUser,setBlockUser]=useState<string|null>(null);
 const [ownProfile,setOwnProfile]=useState<{name?:string;mxc?:string}>({});
 const [wallpaper,setWallpaper]=useState(()=>{try{return localStorage.getItem('larpgram-wallpaper')!=='plain'}catch{return true}});
 useEffect(()=>{try{localStorage.setItem('larpgram-wallpaper',wallpaper?'dots':'plain')}catch{}},[wallpaper]);
 function closeRoomMenu(){
  roomMenu?.trigger.focus({preventScroll:true});
  setRoomMenu(null);
 }
 function showRoomMenu(id:string,trigger:HTMLButtonElement,x:number,y:number){
  setRoomMenu({id,trigger,x,y});
 }
 function openBlock(userId:string){
  setError('');
  setBlockUser(userId);
 }
 const [inviteQuery,setInviteQuery]=useState('');
 const [replies,setReplies]=useState<Record<string,sdk.MatrixEvent|undefined>>({});
 const [action,setAction]=useState<{kind:MessageAction;event:sdk.MatrixEvent;roomId:string}|null>(null);
 const [newRoom,setNewRoom]=useState<'direct'|'group'|'channel'|null>(null);
 const [roomName,setRoomName]=useState('');
 const [invitees,setInvitees]=useState('');
 const newRoomDialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  if(newRoom&&!newRoomDialog.current?.open)newRoomDialog.current?.showModal();
 },[newRoom]);
 const [actionValue,setActionValue]=useState('');
 const actionDialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  if(action&&!actionDialog.current?.open)actionDialog.current?.showModal();
 },[action]);
 const composerInput=useRef<ComposerInputHandle>(null);
 const [drafts,setDrafts]=useState<Drafts>({});
 const [theme,setTheme]=useState<'light'|'dark'>(()=>readTheme());
 useEffect(()=>{
  try {
   localStorage.setItem('larpgram-theme',theme);
  } catch {
   // Keep the selected theme for the current page when storage is unavailable.
  }
 },[theme]);
 const [session,setSession]=useState<Session|null>(null),[client,setClient]=useState<sdk.MatrixClient|null>(null),[owned,setOwned]=useState(false);
 const [status,setStatus]=useState('Подключение…'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[,refresh]=useState(0);
 const savedPacks=useSavedPacks(client,client?.isInitialSyncComplete()===true);
 const running=useRef(false);
 const loginRecovery=useRef<{session:Session;password:string}|null>(null);
 const [recovering,setRecovering]=useState(false);
 const [recoveryAttention,setRecoveryAttention]=useState(false);

 async function restoreHistory(activeClient:sdk.MatrixClient,activeSession:Session,secret:string,recoveryKey:string,signal?:AbortSignal){
  setRecovering(true);
  setRecoveryAttention(false);
  setStatus('Восстанавливаем зашифрованную историю…');
  try{
   if(signal)await waitForInitialSync(activeClient,signal);
   const result=await recover(activeClient,activeSession,secret,recoveryKey,signal);
   if(signal?.aborted)return;
   const message=result.verified?'Веб-устройство подтверждено.':'Подтвердите веб-устройство с Android.';
   setStatus(message);
   setRecoveryAttention(!result.verified);
   refresh(value=>value+1);
  }catch{
   if(signal?.aborted)return;
   setStatus('Не удалось восстановить историю. В настройках можно повторить попытку по паролю или ключу восстановления.');
   setRecoveryAttention(true);
  }finally{
   if(!signal?.aborted)setRecovering(false);
  }
 }
 const [ticket,setTicket]=useState(''),[username,setUsername]=useState(''),[password,setPassword]=useState(''),[code,setCode]=useState(''),[roomId,setRoomId]=useState(''),[call,setCall]=useState<{roomId:string;intent:CallIntent}|null>(null);
 const {incoming,dismiss:dismissIncoming,decline:declineIncoming}=useIncomingCall(client);
 const network=client?.getSyncState();
 const offline=network===sdk.SyncState.Error||network===sdk.SyncState.Reconnecting;
 useEffect(()=>{if(!navigator.locks){setError('Для безопасной работы нужен браузер с Web Locks');return}
 let release:()=>void;let stopped=false;
 navigator.locks.request('larpgram-web-session',{ifAvailable:true},async lock=>{
 if(!lock){setError('Larpgram уже открыт в другой вкладке. Закройте её и обновите эту.');return}
 setOwned(true);try{const s=savedSession();if(s)setDrafts(readDrafts(s.userId));setSession(s)}catch{setError('Не удалось прочитать локальную сессию')}
 await new Promise<void>(r=>{release=r;if(stopped)r()});
 });return()=>{stopped=true;release?.()};},[]);
 useEffect(()=>{
  if(!session||!owned)return;
  const lifecycle=new AbortController();
  let activeClient:sdk.MatrixClient|undefined;
  const pending=loginRecovery.current?.session===session?loginRecovery.current:null;

  void start(session,()=>refresh(value=>value+1)).then(async matrix=>{
   if(lifecycle.signal.aborted){matrix.stopClient();return}
   activeClient=matrix;
   setClient(matrix);
   if(!pending){setStatus('Синхронизация');return}
   if(loginRecovery.current===pending)loginRecovery.current=null;
   const secret=pending.password;
   pending.password='';
   await restoreHistory(matrix,session,secret,'',lifecycle.signal);
  }).catch(()=>{
   if(lifecycle.signal.aborted)return;
   if(pending&&loginRecovery.current===pending)loginRecovery.current=null;
   if(pending)pending.password='';
   setRecovering(false);
   setError('Не удалось открыть сессию. Проверьте сеть и доступность хранилища.');
  });

  return ()=>{lifecycle.abort();activeClient?.stopClient()};
 },[session,owned]);
 async function run(task:()=>Promise<void>){
  if(running.current)return;
  running.current=true;setError('');setBusy(true);
  try{await task()}catch(e){setError(e instanceof Error?e.message:'Ошибка операции')}
  finally{running.current=false;setBusy(false)}
 }
 const rooms=client?.getRooms().sort((a,b)=>
  Number(!!b.tags['m.favourite'])-Number(!!a.tags['m.favourite'])||b.getLastActiveTimestamp()-a.getLastActiveTimestamp()
 )??[];
 const room=client?.getRoom(roomId)??null;
 const channel=!!room&&isBroadcastRoom(room);
 const linkedRoom=channel&&client&&room?discussionRoomId(client,room):undefined;
 const [settingsRoom,setSettingsRoom]=useState<string>();
 const [postComments,setPostComments]=useState<{post:sdk.MatrixEvent;trigger:HTMLButtonElement}>();
 const activeComments=room&&postComments?.post.getRoomId()===room.roomId?postComments:undefined;
 useEffect(()=>client?observeChannelPosts(client):undefined,[client]);
 function closeComments(){
  setPostComments(undefined);
  requestAnimationFrame(()=>activeComments?.trigger.focus({preventScroll:true}));
 }
 const canWrite=!!session&&room?.getMyMembership()==='join'&&room.currentState.maySendEvent(sdk.EventType.RoomMessage,session.userId);
 useEffect(()=>{
  if(!session)return;
  try{setRoomId(sessionStorage.getItem('larpgram-active-room:'+session.userId)??'')}catch{}
 },[session]);
 useEffect(()=>{
  if(session&&owned)writeDrafts(session.userId,drafts);
 },[session,owned,drafts]);
 const text=drafts[roomId]??'';
 const reply=replies[roomId];

 function updateDraft(id:string,value:string,expected?:string){
  setDrafts(current=>{
   if(expected!==undefined&&current[id]!==expected)return current;
   const next={...current};
   if(value)next[id]=value;
   else delete next[id];
   return next;
  });
 }
 const accountName=session?.userId.split(':')[0].replace(/^@/,'')??'';
 const displayName=session ? (ownProfile.name??client?.getUser(session.userId)?.displayName)||accountName : '';
 const visibleVideo=!!roomId&&videoRoom===roomId&&view==='chats';
 const token=client?.getAccessToken();
 const ownAvatar=session?ownProfile.mxc??client?.getUser(session.userId)?.avatarUrl:null;
 useEffect(()=>{
  if(!client||!session)return;
  let active=true;
  void client.getProfileInfo(session.userId).then(data=>{
   if(active)setOwnProfile(current=>({name:current.name??data.displayname,mxc:current.mxc??data.avatar_url}));
  }).catch(()=>{ /* Sync data remains available as a fallback. */ });
  return ()=>{active=false};
 },[client,session]);
 const peers=directPeers(client);
 const presentation=client&&room?roomPresentation(client,room,peers):null;
 const peerActivity=useContactActivity(client,presentation?.peer);
 function selectRoom(id:string){
  setRoomMenu(null);
  if(id!==roomId){
   setFileDrag(false);setSearchOpen(false);setEmojiOpen(false);setSelectedSticker(undefined);setVideoRoom('');
   setRoomDetails(null);setJumpRequest(null);
  }
  setRoomId(id);
  if(session)try{sessionStorage.setItem('larpgram-active-room:'+session.userId,id)}catch{}
  profile.close();
  if(id)requestAnimationFrame(()=>{
   const back=backToChats.current;
   if(back?.getClientRects().length)back.focus({preventScroll:true});
  });
 }
 function showChats(){
  const selected=document.querySelector<HTMLButtonElement>('.rooms [aria-current="true"]');
  selectRoom('');
  requestAnimationFrame(()=>(selected?.isConnected?selected:railSearch.current)?.focus({preventScroll:true}));
 }
 function openDirect(id:string){
  const direct=rooms.find(candidate=>candidate.getMyMembership()==='join'&&client&&roomPresentation(client,candidate,peers).peer===id);
  if(direct&&direct.roomId!==roomId)selectRoom(direct.roomId);
  else if(direct||presentation?.peer===id)closeDetails();
  else{setError('');setInvitees(id);setInviteQuery('');setRoomName('');setNewRoom('direct')}
 }
 const joinedRooms=rooms.filter(r=>['join','invite'].includes(r.getMyMembership())&&!r.isSpaceRoom());
 const spaces=rooms.filter(r=>r.isSpaceRoom()&&r.getMyMembership()==='join');
 const selectedSpace=spaces.find(space=>space.roomId===folder);
 const folderRooms=new Set<string>();
 function addChildren(space:sdk.Room){
  for(const event of space.currentState.getStateEvents(sdk.EventType.SpaceChild)){
   const id=event.getStateKey();
   if(!id||folderRooms.has(id)||!Array.isArray(event.getContent().via)||!event.getContent().via.length)continue;
   folderRooms.add(id);
   const child=spaces.find(candidate=>candidate.roomId===id);
   if(child)addChildren(child);
  }
 }
 if(selectedSpace)addChildren(selectedSpace);
 const needle=query.trim().toLocaleLowerCase();
 const visibleRooms=joinedRooms.filter(r=>
  (roomFilter==='archive'||!selectedSpace||folderRooms.has(r.roomId))&&
  (roomFilter==='archive'?!!r.tags['m.lowpriority']:!r.tags['m.lowpriority'])&&
  [r.name,peers.get(r.roomId)].some(value=>value?.toLocaleLowerCase().includes(needle))
 );
 function muted(id:string){
  return client?.getRoomPushRule('global',id)?.actions.some(action=>action==='dont_notify')??false;
 }
 function roomActions(target:sdk.Room,peer?:string){
  const broadcast=isBroadcastRoom(target);
  const related=client&&broadcast?discussionRoomId(client,target):undefined;
  return <div className="room-detail-actions">
   {roomMenu?.fromHeader&&broadcast&&session&&canEditChannel(target,session.userId)&&<button type="button" onClick={()=>{closeRoomMenu();setSettingsRoom(target.roomId)}}><Icon name="edit"/>Настройки канала</button>}
   {roomMenu?.fromHeader&&related&&client?.getRoom(related)?.getMyMembership()==='join'&&<button type="button" onClick={()=>{closeRoomMenu();selectRoom(related)}}><Icon name="chat"/>Группа обсуждения</button>}
   {roomMenu?.fromHeader&&client&&(!isBroadcastRoom(target)||activeCall(client,target))&&<button type="button" onClick={()=>{
    closeRoomMenu();
    setCall({roomId:target.roomId,intent:intentFor(!!peer,true,activeCall(client,target))});
   }}><Icon name="camera"/>Видеозвонок</button>}
   {(['m.favourite','m.lowpriority'] as const).map(tag=><button key={tag} type="button" disabled={busy} onClick={()=>void run(async()=>{
    if(target.tags[tag])await client!.deleteRoomTag(target.roomId,tag);
    else await client!.setRoomTag(target.roomId,tag,{});
    closeRoomMenu();
   })}><Icon name={tag==='m.favourite'?'pin':'archiveBox'}/>{tag==='m.favourite'?(target.tags[tag]?'Открепить чат':'Закрепить чат'):(target.tags[tag]?'Вернуть из архива':'В архив')}</button>)}
   <button type="button" disabled={busy} onClick={()=>void run(async()=>{
    await client!.setRoomMutePushRule('global',target.roomId,!muted(target.roomId));
    refresh(current=>current+1);closeRoomMenu();
   })}><Icon name={muted(target.roomId)?'bell':'mute'}/>{muted(target.roomId)?'Включить уведомления':'Отключить уведомления'}</button>
   {roomMenu?.fromHeader&&peer&&peer!==session?.userId&&<button type="button" className="danger-action" disabled={busy} onClick={()=>{
    closeRoomMenu();
    openBlock(peer);
   }}><Icon name="ban"/>{client?.isUserIgnored(peer)?'Разблокировать пользователя':'Заблокировать пользователя'}</button>}
  </div>;
 }
 const menuRoom=roomMenu?client?.getRoom(roomMenu.id):null;
 const menuPeer=client&&menuRoom&&roomMenu?.fromHeader?roomPresentation(client,menuRoom,peers).peer:undefined;
 const blocked=!!blockUser&&!!client?.isUserIgnored(blockUser);
 return <AvatarProvider token={token}><div className={session?'app':'app signed-out'} data-theme={theme} data-wallpaper={wallpaper?'dots':'plain'}
  data-pane={view==='profile'?'profile':room?'chat':'list'} style={chatList.width===null?undefined:{'--chat-list-width':chatList.width+'px'} as React.CSSProperties}>
 {session&&<aside id="chat-list" className="rail" aria-label={profile.page?'Личный профиль и настройки':'Список чатов'}>
 <div className="chat-list-content" hidden={!!profile.page}>
 <div className="rail-heading"><div className="brand"><span aria-hidden="true"><Icon name="chatBrand" size={20}/></span><strong className="rail-brand-name">larpgram</strong></div>
 <div className="rail-tools"><IconButton icon="archiveBox" size={20} label="Архив" aria-pressed={roomFilter==='archive'} onClick={()=>setRoomFilter(current=>current==='archive'?'all':'archive')}/>
 <IconButton icon="edit" size={20} label="Новый чат" className="new-room-button" variant="primary" disabled={!client||busy} onClick={()=>{setError('');setRoomName('');setInvitees('');setInviteQuery('');setNewRoom('direct')}}/></div></div>
 {offline&&<small className="connection-status" role="status">Нет связи · переподключаемся</small>}
 <div className="rail-search"><Icon name="search" size={19}/><input ref={railSearch} className="search" type="search" aria-label="Поиск чатов" placeholder="Поиск чатов" value={query} onChange={e=>setQuery(e.target.value)}/></div>
 {spaces.length>0&&<nav className="room-folders" aria-label="Папки">
  <button type="button" title="Все папки" aria-label="Все папки" aria-pressed={roomFilter==='all'&&!selectedSpace} onClick={()=>{setFolder('');setRoomFilter('all')}}>
   <Icon name="chat" size={17}/><span>Все чаты</span>
  </button>
  {spaces.map(space=><button key={space.roomId} type="button" title={space.name} aria-pressed={roomFilter==='all'&&folder===space.roomId} onClick={()=>{setFolder(space.roomId);setRoomFilter('all')}}>
   <Icon name="archive" size={17}/><span>{space.name}</span>
  </button>)}
 </nav>}
 {roomFilter==='archive'&&<h2 className="rail-section-title">Архив</h2>}
 <nav className="rooms" aria-label="Чаты">
 {visibleRooms.map(r=>{
  const unread=r.getUnreadNotificationCount();
   const draft=drafts[r.roomId]?.trim();
  const preview=r.getMyMembership()==='invite'?'Приглашение':client&&activeCall(client,r)?'Идёт звонок':draft?`Черновик: ${draft}`:roomPreview(r,!!peers.get(r.roomId));
  const quiet=muted(r.roomId);
  const pinned=!!r.tags['m.favourite'];
  return <button type="button" className="room" aria-label={unread?`${r.name}, непрочитанных уведомлений: ${unread}`:r.name} title={r.name} aria-current={view==='chats'&&roomId===r.roomId} key={r.roomId} onClick={()=>selectRoom(r.roomId)}
   onContextMenu={event=>{if(r.getMyMembership()==='join'){event.preventDefault();showRoomMenu(r.roomId,event.currentTarget,event.clientX,event.clientY)}}}
   onKeyDown={event=>{if(contextKey(event)&&r.getMyMembership()==='join'){event.preventDefault();const rect=event.currentTarget.getBoundingClientRect();showRoomMenu(r.roomId,event.currentTarget,rect.left+32,rect.bottom)}}}>
   <Avatar {...roomPresentation(client!,r,peers).avatar}/>
   <span className="room-info">
    <span className="room-title"><strong>{r.name}</strong>{quiet&&<span className="room-muted" title="Уведомления отключены" role="img" aria-label="Уведомления отключены"><Icon name="mute" size={13}/></span>}
     {r.getLastLiveEvent()&&<time>{roomTime(r.getLastActiveTimestamp())}</time>}</span>
    <span className="room-preview"><small className={draft?'draft-preview':undefined}>{preview}</small>
     {pinned&&<span title="Чат закреплён" role="img" aria-label="Чат закреплён"><Icon name="pin" size={13}/></span>}
     {unread>0&&<span className="unread-count" data-muted={quiet}>{unread>99?'99+':unread}</span>}
    </span>
   </span>
   {unread>0&&<span className="unread-count compact-unread" data-muted={quiet} aria-hidden="true">{unread>99?'99+':unread}</span>}
  </button>;
 })}
 {visibleRooms.length===0&&<p className="empty-list" role="status">{!client||!client.isInitialSyncComplete()?'Синхронизация…':needle?'Чаты не найдены':roomFilter==='archive'?'Архив пуст':selectedSpace?'В папке нет чатов':'Чатов пока нет'}</p>}
 {client&&needle.length>=2&&<UserDirectory client={client} query={query} choose={openDirect}/>}
 </nav>
 <div className="account-bar"><button id="open-profile" className="account" type="button" aria-label="Профиль" title="Профиль" aria-current={view==='profile'} disabled={!client} onClick={()=>profile.open('profile','open-profile')}><Avatar own name={displayName} mxc={ownAvatar} identity={session.userId}/><span className="room-info"><strong>{displayName}</strong><small>Профиль и настройки</small></span><Icon name="chevron" size={17}/></button></div>
 </div>
 <ChatListResize {...chatList} ownProfile={!!profile.page}/>
 {profile.page&&client&&<ProfileWorkspace client={client} session={session} nav={profile} name={displayName} mxc={ownAvatar}
  chooseRoom={selectRoom} onUpdate={patch=>setOwnProfile(current=>({...current,...patch}))}
  logout={async()=>{
   await logout(client,session);
   writeDrafts(session.userId,{});profile.close();setClient(null);setSession(null);setRecoveryAttention(false);
   setStatus('Подключение…');setRoomId('');setQuery('');setRoomFilter('all');setFolder('');setOwnProfile({});
   setAttachments({});setRoomDetails(null);setDrafts({});setReplies({});setPassword('');dismissIncoming();setCall(null);
  }}
  theme={theme} setTheme={setTheme} wallpaper={wallpaper} setWallpaper={setWallpaper}
  mutedRooms={joinedRooms.filter(candidate=>muted(candidate.roomId))}
  recovering={recovering} recoveryStatus={recovering||recoveryAttention||status==='Веб-устройство подтверждено.'?status:''}
  restore={(secret,key)=>restoreHistory(client,session,secret,key)} onMatrixUpdate={()=>refresh(value=>value+1)}/>}
 </aside>}
 <main><MusicPlayer key={session?.userId} client={client}>
 {error&&!blockUser&&<div role="alert" className="error">{error}</div>}{!session?<section className="auth glass"><div className="auth-mark" aria-label="Larpgram"><Icon name="chatBrand" size={34}/></div>
 {authMode!=='login'?<AccountForm mode={authMode} onBack={()=>setAuthMode('login')} onDone={name=>{
  setUsername(name);setAuthNotice(authMode==='register'?'Аккаунт создан. Теперь можно войти.':'Пароль обновлён. Войдите с новым паролем.');setAuthMode('login');
 }}/>:<><h2>{ticket?'Подтверждение входа':'Вход'}</h2>{ticket&&<p>Введите шестизначный код из письма.</p>}{authNotice&&<p role="status">{authNotice}</p>}<form onSubmit={e=>{e.preventDefault();run(async()=>{
 let name=username;if(ticket){name=(await api('/account/login/confirm',{ticket,code})).username}else{const r=await api('/account/login/start',{login:username,password});name=r.username;if(r.code_required){setTicket(r.ticket);return}}
 const next=await login(name,password);
 loginRecovery.current={session:next,password};
 setRecovering(true);
 setDrafts(readDrafts(next.userId));setSession(next);setPassword('');setTicket('');setCode('');
 })}}><label>Ник или почта<input autoComplete="username" required disabled={!!ticket||busy} value={username} onChange={e=>setUsername(e.target.value)}/></label><PasswordInput label="Пароль" autoComplete="current-password" required disabled={busy||!!ticket} value={password} onChange={setPassword}/>{ticket&&<label>Код из письма<input required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" value={code} onChange={e=>setCode(e.target.value)}/></label>}<Button variant="primary" type="submit" className="auth-next" busy={busy} disabled={!owned}>{busy?'Подождите…':ticket?'Подтвердить':'Войти'}{!busy&&<Icon name="arrowNext"/>}</Button>{ticket&&<button type="button" onClick={()=>{setTicket('');setCode('')}} disabled={busy}>Назад</button>}</form>
 {!ticket&&<div className="auth-links">
  <button type="button" disabled={!owned||busy} onClick={()=>{setError('');setPassword('');setAuthMode('register')}}>Регистрация</button>
  <button type="button" disabled={!owned||busy} onClick={()=>{setError('');setPassword('');setAuthMode('reset')}}>Забыли пароль?</button>
 </div>}
 </>}</section>:<>
 <div className="conversation-layout">
 <section className="chat" aria-label="Переписка" data-channel={channel} inert={!!activeComments} data-file-drag={fileDrag}
  onDragOver={event=>{if(canWrite&&event.dataTransfer.types.includes('Files')){event.preventDefault();event.dataTransfer.dropEffect='copy';setFileDrag(true)}}}
  onDragLeave={event=>{if(!(event.relatedTarget instanceof Node&&event.currentTarget.contains(event.relatedTarget)))setFileDrag(false)}}
  onDrop={event=>{setFileDrag(false);if(canWrite&&event.dataTransfer.files.length){event.preventDefault();addFiles(roomId,Array.from(event.dataTransfer.files))}}}>
 {room&&<header className="chat-header">
  <button ref={backToChats} className="icon-button chat-back" type="button" aria-label="К списку чатов" title="К списку чатов" onClick={showChats}><Icon name="arrowBack" size={22}/></button>
  {room&&presentation?<button type="button" className="chat-identity" ref={headerIdentity} aria-expanded={!!roomDetails} aria-controls={roomDetails?'conversation-details':undefined} onClick={event=>{
   if(roomDetails)closeDetails();
   else openDetails(presentation.peer?{kind:'user',userId:presentation.peer}:{kind:'room'},event.currentTarget);
  }}>
   <Avatar {...presentation.avatar}/>
   <span className="chat-heading"><strong>{room.name}</strong>{!presentation.avatar.saved&&(presentation.peer?<ContactActivity activity={peerActivity}/>:<small>{memberCountLabel(room)}</small>)}</span>
  </button>:null}
  {room?.getMyMembership()==='join'&&client&&<div className="call-buttons">
   {activeCall(client,room)&&<small className="call-active">Идёт звонок</small>}
   {(!isBroadcastRoom(room)||activeCall(client,room))&&<IconButton icon="phone" label="Аудиозвонок" onClick={()=>setCall({roomId,intent:intentFor(!!presentation?.peer,false,activeCall(client,room))})}/>}
   <button ref={chatSearchToggle} className="icon-button" type="button" aria-label="Поиск в чате" title="Поиск в чате" aria-expanded={searchOpen}
    aria-controls={searchOpen?'chat-search':undefined} onClick={()=>setSearchOpen(!searchOpen)}><Icon name="search"/></button>
   <IconButton icon="overflow" label="Действия с чатом" aria-expanded={!!roomMenu?.fromHeader} onClick={event=>{
    if(roomMenu?.fromHeader){closeRoomMenu();return}
    const trigger=event.currentTarget;
    const rect=trigger.getBoundingClientRect();
    setRoomMenu({id:room.roomId,trigger,x:rect.right,y:rect.bottom+8,align:'end',fromHeader:true});
   }}/>
  </div>}
 </header>}
 <Timeline key={'timeline:'+roomId} room={room} client={client} userId={session.userId} status={status} busy={busy} searchOpen={searchOpen} setSearchOpen={setSearchOpen} closeSearch={closeSearch} jumpRequest={jumpRequest} savedPacks={savedPacks} openComments={(post,trigger)=>{setRoomDetails(null);setPostComments({post,trigger})}}
 onStickerPack={event=>{setSelectedSticker(event);setMediaTab('sticker');setEmojiOpen(true)}}
 onProfile={(id,trigger)=>openDetails({kind:'user',userId:id},trigger)}
 onRetry={event=>run(async()=>{if(client&&room){await client.resendEvent(event,room);const body=event.getContent().body;if(typeof body==='string'&&event.getContent().msgtype===sdk.MsgType.Text)updateDraft(roomId,'',body)}})}
 onAction={(kind,event)=>{
  if(kind==='copy'){void navigator.clipboard.writeText(messageBody(event)).catch(()=>setError('Не удалось скопировать сообщение'));return}
  if(kind==='copy-link'){
   const id=event.getId();
   if(id)void navigator.clipboard.writeText('https://matrix.to/#/'+encodeURIComponent(roomId)+'/'+encodeURIComponent(id))
    .catch(()=>setError('Не удалось скопировать ссылку'));
   return;
  }
  if(kind==='pin'){
   const id=event.getId();
   if(!client||!room||!id)return;
   void run(async()=>{
    const state=room.currentState.getStateEvents(sdk.EventType.RoomPinnedEvents,'')?.getContent().pinned;
    const pins:Array<string>=Array.isArray(state)?state:[];
    await client.sendStateEvent(roomId,sdk.EventType.RoomPinnedEvents,{pinned:pins.includes(id)?pins.filter(pin=>pin!==id):[...pins,id]},'');
   });
   return;
  }
  setError('');setActionValue(kind==='edit'?messageBody(event):'');setAction({kind,event,roomId});
 }}
 onReact={(id,key,ownReaction)=>run(async()=>{
  if(!client)return;
  if(ownReaction)await client.redactEvent(roomId,ownReaction);
  else if(room?.currentState.maySendEvent(sdk.EventType.Reaction,session.userId)&&(!channel||allowsReaction(reactionPolicy(room),key)))await client.sendEvent(roomId,sdk.EventType.Reaction,{'m.relates_to':{rel_type:sdk.RelationType.Annotation,event_id:id,key}});
 })}
 onReply={event=>{setReplies(current=>({...current,[roomId]:event}));composerInput.current?.focus()}}/>
 {room?.getMyMembership()==='invite'&&client&&<div className="invite-actions glass">
  <button type="button" disabled={busy} onClick={()=>run(async()=>{await client.joinRoom(roomId)})}>Принять приглашение</button>
  <button type="button" disabled={busy} onClick={()=>run(async()=>{await client.leave(roomId);selectRoom('')})}>Отклонить</button>
 </div>}
 {reply&&canWrite&&<div className="reply-draft glass">
  <div><strong>Ответ · {room?.getMember(reply.getSender()??'')?.name??reply.getSender()}</strong><span>{messageBody(reply)}</span></div>
  <button type="button" className="icon-button" aria-label="Отменить ответ" title="Отменить ответ" onClick={()=>setReplies(current=>({...current,[roomId]:undefined}))}><Icon name="close"/></button>
 </div>}
 {client&&canWrite&&room&&<PendingAttachments key={'attachments:'+roomId} client={client} room={room} items={attachments[roomId]??[]} busy={busy||uploading} reply={reply}
  update={(id,caption)=>setAttachments(current=>({...current,[roomId]:(current[roomId]??[]).map(item=>item.id===id?{...item,caption}:item)}))}
  remove={id=>setAttachments(current=>({...current,[roomId]:(current[roomId]??[]).filter(item=>item.id!==id)}))}
  onBusy={setUploading} onSent={item=>{if(item.pickerGif)rememberPickerGif(session.userId,item.pickerGif)}} consumeReply={()=>setReplies(current=>current[roomId]===reply?{...current,[roomId]:undefined}:current)}/>}
 <div className="composer-dock glass" hidden={!canWrite}>
 {canWrite&&room&&<form id="message-composer" className="composer" onSubmit={e=>{e.preventDefault();run(async()=>{if(!text.trim()||busy||uploading)return;const replyId=reply?.getId();
 const message={msgtype:sdk.MsgType.Text as const,...packMessage(text,savedPacks)};
 if(replyId){
  await client!.sendMessage(roomId,{...message,'m.relates_to':{'m.in_reply_to':{event_id:replyId}}});
  setReplies(current=>current[roomId]===reply?{...current,[roomId]:undefined}:current);
 }else{
  await client!.sendMessage(roomId,message);
 }
 if(mediaTab==='emoji')setEmojiOpen(false);
 updateDraft(roomId,'',text)})}}>
 <label className="attach icon-button" title="Прикрепить файл"><Icon name="clip" size={22}/><input aria-label="Прикрепить файлы" type="file" multiple onChange={event=>{addFiles(roomId,Array.from(event.target.files??[]));event.target.value=''}}/></label>
 <ComposerInput key={roomId} ref={composerInput} label={channel?"Публикация":"Сообщение"} value={text} packs={savedPacks}
  onFiles={files=>addFiles(roomId,files)} onChange={value=>updateDraft(roomId,value)}
  onTyping={()=>{if(emojiOpen&&mediaTab==='emoji')setEmojiOpen(false)}}/>
 <button type="button" className="icon-button" aria-label="Медиапанель" title="Эмодзи, стикеры и GIF" aria-expanded={emojiOpen} onClick={event=>{
  setSelectedSticker(undefined);
  if(!emojiOpen){
   setMediaTab('emoji');
   if(event.nativeEvent instanceof PointerEvent&&event.nativeEvent.pointerType==='mouse')composerInput.current?.focus();
  }
  setEmojiOpen(!emojiOpen);
 }}><Icon name={emojiOpen?'keyboard':'emoji'} size={22}/></button>
 {room.hasEncryptionStateEvent()&&!text.trim()&&<IconButton icon={recordMode==='voice'?'videoNote':'mic'} size={19} className="record-mode" label={recordMode==='voice'?'Переключить на видеосообщение':'Переключить на голосовое'} onClick={()=>setRecordMode(mode=>mode==='voice'?'video':'voice')}/>}</form>}
 {canWrite&&!!text.trim()&&<IconButton icon="send" className="send-button" label="Отправить" variant="primary" type="submit" form="message-composer" disabled={uploading} busy={busy}/>}
 {emojiOpen&&client&&room&&<ComposerMedia tab={mediaTab} onTabChange={setMediaTab} key={'media:'+roomId+':'+(selectedSticker?.getId()??'picker')} selectedSticker={selectedSticker} client={client} room={room} saved={savedPacks} busy={busy||uploading} close={()=>{setEmojiOpen(false);requestAnimationFrame(()=>composerInput.current?.focus())}}
  stageFile={(file,gif)=>addFiles(roomId,[file],gif)}
  onBackspace={()=>composerInput.current?.backspace()}
  sendSticker={sticker=>void run(async()=>{
   await client.sendEvent(roomId,sdk.EventType.Sticker,{body:sticker.name,url:sticker.url,info:sticker.info,...(sticker.pack?{[stickerPackField]:sticker.pack}:{})});
   rememberPickerSticker(session.userId,sticker.url);setEmojiOpen(false);
  })}
  insertEmoji={emoji=>composerInput.current?.insert(emoji)}/>}
 {visibleVideo&&room&&client&&<VideoNote key={'video:'+roomId} client={client} roomId={roomId} close={()=>setVideoRoom('')}/>}
 {canWrite&&room&&client&&<VoiceRecorder key={'voice:'+roomId} client={client} roomId={roomId} encrypted={room.hasEncryptionStateEvent()} idleHidden={!!text.trim()||visibleVideo} videoMode={recordMode==='video'&&room.hasEncryptionStateEvent()} onVideo={()=>setVideoRoom(roomId)}/>}
 </div>
 {room?.getMyMembership()==='join'&&!canWrite&&(channel?<button type="button" className="channel-subscriber-bar glass" disabled={busy} onClick={()=>void run(async()=>{
  await client!.setRoomMutePushRule('global',roomId,!muted(roomId));
  refresh(value=>value+1);
 })}><Icon name={muted(roomId)?'bell':'mute'} size={19}/>{muted(roomId)?'Включить уведомления':'Отключить уведомления'}</button>:<small className="read-only-chat">Отправка сообщений недоступна</small>)}
 </section>
 {room&&client&&activeComments&&<ChannelComments key={activeComments.post.getId()} client={client} channel={room} post={activeComments.post}
  close={closeComments} openGroup={id=>{setPostComments(undefined);selectRoom(id)}} describe={messageBody}/>}
 {room&&client&&presentation&&roomDetails&&<ConversationDetails key={roomId} room={room} client={client} avatar={presentation.avatar} target={roomDetails}
  close={closeDetails} openUser={id=>openDetails({kind:'user',userId:id})} openDirect={openDirect}
  peer={presentation.peer} peerActivity={peerActivity} openBlock={openBlock}
  channelActions={channel?{canEdit:canEditChannel(room,session.userId),edit:()=>setSettingsRoom(roomId),muted:muted(roomId),
   toggleMute:()=>void run(async()=>{await client.setRoomMutePushRule('global',roomId,!muted(roomId));refresh(value=>value+1)}),
   discussion:linkedRoom&&client.getRoom(linkedRoom)?.getMyMembership()==='join'?()=>selectRoom(linkedRoom):undefined}:undefined}
  openChat={selectRoom} jump={id=>{setJumpRequest({id});closeDetails()}} describe={messageBody}/>}
 </div>
 {client&&settingsRoom&&client.getRoom(settingsRoom)&&<ChannelSettings key={settingsRoom} room={client.getRoom(settingsRoom)!}
  client={client} packs={savedPacks} close={()=>setSettingsRoom(undefined)} changed={()=>refresh(value=>value+1)}/>}
 {roomMenu&&menuRoom&&<ContextActions anchor={roomMenu} close={()=>setRoomMenu(null)} label="Действия с чатом">{roomActions(menuRoom,menuPeer)}</ContextActions>}
 {client&&blockUser&&<Confirm title={`${blocked?'Разблокировать':'Заблокировать'} ${userPresentation(client,room,blockUser).name}?`}
  action={blocked?'Разблокировать':'Заблокировать'} busy={busy} onCancel={()=>{setBlockUser(null);setError('')}}
  onConfirm={()=>void run(async()=>{
   const ignored=client.getIgnoredUsers();
   await client.setIgnoredUsers(blocked?ignored.filter(id=>id!==blockUser):[...new Set([...ignored,blockUser])]);
   setBlockUser(null);
  })}>
  {!blocked&&<p>Сообщения этого пользователя будут скрыты во всех чатах.</p>}
  {error&&<p role="alert" className="error">{error}</p>}
 </Confirm>}
 {newRoom&&client&&<dialog ref={newRoomDialog} className="message-dialog" onCancel={event=>{event.preventDefault();if(!busy)setNewRoom(null)}}>
  <form onSubmit={event=>{event.preventDefault();if(busy)return;run(async()=>{
   const users=[...new Set(invitees.split(/[\s,]+/).filter(Boolean))];
   if(users.some(user=>!/^@[^\s:]+:[^\s]+$/.test(user)||user===session.userId)){
    throw Error('Укажите полные Matrix ID других пользователей');
   }
   if(newRoom==='direct'&&users.length!==1)throw Error('Для личного чата укажите один Matrix ID');
   if(newRoom!=='direct'&&!roomName.trim())return;
   const created=await client.createRoom({
    preset:sdk.Preset.PrivateChat,
    name:newRoom!=='direct'?roomName.trim():undefined,
    power_level_content_override:newRoom==='channel'?configureChannelRoles({},assistantDefaults):undefined,
    invite:users,
    is_direct:newRoom==='direct',
    initial_state:[{type:sdk.EventType.RoomEncryption,state_key:'',content:{algorithm:'m.megolm.v1.aes-sha2'}}],
   });
   setNewRoom(null);
   selectRoom(created.room_id);
   if(newRoom==='channel')setSettingsRoom(created.room_id);
   if(newRoom==='direct'){
    const direct=client.getAccountData(sdk.EventType.Direct)?.getContent()??{};
    const existing=direct[users[0]];
    await client.setAccountData(sdk.EventType.Direct,{...direct,[users[0]]:[...new Set([...(Array.isArray(existing)?existing:[]),created.room_id])]});
   }
  })}}>
   <h2>Новый чат</h2>
   <select value={newRoom} onChange={event=>setNewRoom(event.target.value as 'direct'|'group'|'channel')} aria-label="Тип чата">
    <option value="direct">Личный чат</option><option value="group">Группа</option><option value="channel">Канал</option>
   </select>
   {newRoom!=='direct'&&<input aria-label="Название" placeholder={newRoom==='channel'?'Название канала':'Название группы'} required value={roomName} onChange={event=>setRoomName(event.target.value)}/>}
   <input type="search" aria-label="Поиск участников" placeholder="Имя или Matrix ID" value={inviteQuery} onChange={event=>setInviteQuery(event.target.value)}/>
   <UserDirectory client={client} query={inviteQuery} choose={id=>{
    setInvitees(current=>newRoom==='direct'?id:[...new Set([...current.split(/[\s,]+/).filter(Boolean),id])].join(', '));
    setInviteQuery('');
   }}/>
   <input aria-label="Matrix ID участников" placeholder="@имя:сервер" required={newRoom==='direct'} value={invitees} onChange={event=>setInvitees(event.target.value)}/>
   {error&&<p role="alert" className="error">{error}</p>}
   <div className="dialog-actions">
    <Button disabled={busy} onClick={()=>setNewRoom(null)}>Отмена</Button>
    <Button type="submit" variant="primary" busy={busy}>Создать</Button>
   </div>
  </form>
 </dialog>}
 {action&&client&&<dialog ref={actionDialog} className="message-dialog" onCancel={event=>{event.preventDefault();if(!busy)setAction(null)}}>
  <form onSubmit={event=>{event.preventDefault();run(async()=>{
   const id=action.event.getId();
   if(!id||action.event.isRedacted())throw Error('Сообщение уже недоступно');
   if(action.kind==='delete')await client.redactEvent(action.roomId,id);
   else if(action.kind==='edit'){
    const body=actionValue.trim();
    if(!body)return;
    await client.sendMessage(action.roomId,{
     msgtype:sdk.MsgType.Text,body:'* '+body,
     'm.new_content':{msgtype:sdk.MsgType.Text,body},
     'm.relates_to':{rel_type:sdk.RelationType.Replace,event_id:id},
    });
   }else{
    const destination=client.getRoom(actionValue);
    const source=client.getRoom(action.roomId);
    if(!source||destination?.getMyMembership()!=='join'||source.hasEncryptionStateEvent()&&!destination.hasEncryptionStateEvent()){
     throw Error('Чат недоступен для пересылки');
    }
    const sender=action.event.getSender();
    const author=sender?userPresentation(client,source,sender).name:'';
    if(isBroadcastRoom(source)){
     const copied=copyPostContent(action.event);
     if(!copied)throw Error('Этот пост нельзя переслать');
     const attribution=action.event.getContent()[forwardedField];
     const content={...copied.content,[forwardedField]:typeof attribution?.name==='string'?attribution:
      {name:source.name,roomId:source.roomId,eventId:id,isChannel:true}};
     await client.sendEvent(destination.roomId,copied.type,content);
    }else await client.sendTextMessage(destination.roomId,author?`Переслано от ${author}\n\n${messageBody(action.event)}`:messageBody(action.event));
   }
   setAction(null);
  })}}>
   <h2>{action.kind==='edit'?'Изменить сообщение':action.kind==='delete'?'Удалить сообщение?':'Переслать сообщение'}</h2>
   {action.kind==='edit'&&<input aria-label="Новый текст" value={actionValue} onChange={event=>setActionValue(event.target.value)} autoFocus/>}
   {action.kind==='forward'&&<div className="forward-rooms" aria-label="Чат назначения">
    {joinedRooms.filter(r=>r.getMyMembership()==='join'&&(!client.getRoom(action.roomId)?.hasEncryptionStateEvent()||r.hasEncryptionStateEvent())).map(r=>
     <button key={r.roomId} type="button" className="person-row" aria-pressed={actionValue===r.roomId} onClick={()=>setActionValue(r.roomId)}>
      <Avatar {...roomPresentation(client,r,peers).avatar}/><span><strong>{r.name}</strong></span>
     </button>)}
   </div>}
   {action.kind!=='edit'&&<p className="action-preview">{messageBody(action.event)}</p>}
   {error&&<p role="alert" className="error">{error}</p>}
   <div className="dialog-actions">
    <Button disabled={busy} onClick={()=>setAction(null)}>Отмена</Button>
    <Button type="submit" variant={action.kind==='delete'?'danger':'primary'} busy={busy} disabled={action.kind!=='delete'&&!actionValue.trim()}>{action.kind==='edit'?'Сохранить':action.kind==='delete'?'Удалить':'Переслать'}</Button>
   </div>
  </form>
 </dialog>}
 {incoming&&client&&!call&&<section className="incoming-call glass" aria-label="Входящий звонок">
  <Avatar {...userPresentation(client,incoming.room,incoming.sender)}/>
  <div><strong>{userPresentation(client,incoming.room,incoming.sender).name}</strong><small>{incoming.video?'Входящий видеозвонок':'Входящий аудиозвонок'}</small></div>
  <button type="button" onClick={()=>{dismissIncoming();selectRoom(incoming.room.roomId);setCall({roomId:incoming.room.roomId,intent:intentFor(!!roomPresentation(client,incoming.room,peers).peer,incoming.video,true)})}} aria-label="Принять звонок" title="Принять звонок" className="icon-button call-accept"><Icon name="phone"/></button>
  <button type="button" onClick={()=>void declineIncoming().catch(()=>setError('Не удалось передать отклонение звонка'))} aria-label="Отклонить звонок" title="Отклонить звонок" className="icon-button call-leave"><Icon name="hangup"/></button>
 </section>}
 {call&&client&&<Suspense fallback={<div className="call-overlay"><p role="status">Загрузка звонка…</p></div>}><CallOverlay key={call.roomId} client={client} roomId={call.roomId} intent={call.intent} theme={theme} onClose={()=>setCall(null)}/></Suspense>}
 </>}</MusicPlayer></main></div></AvatarProvider>
}
createRoot(document.getElementById('root')!).render(<App/>);
