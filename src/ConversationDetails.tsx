import {Button,IconButton} from './Controls';
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {EventType,type MatrixClient,type MatrixEvent,type Room} from 'matrix-js-sdk';
import {Attachment} from './Attachment';
import {ChatListResize,usePanelWidth} from './ChatListResize';
import {messageLinks,profileMediaKind} from './profileMedia';
import {Avatar} from './Avatar';
import {Icon} from './Icon';
import {directPeers,isBroadcastRoom,memberCountLabel,roomPresentation,userHandle,userPresentation} from './roomPresentation';
import {useProfileBio} from './ProfileBio';
import {ContactActivity,useContactActivity} from './ContactActivity';

export type DetailsTarget={kind:'room'}|{kind:'user';userId:string};

const categories=[
  ['visual','Фото и видео'],['file','Файлы'],['links','Ссылки'],['music','Музыка'],['gif','GIF'],['voice','Голосовые и кружочки'],['groups','Общие группы'],
] as const;
type Category=typeof categories[number][0];
type MediaCategory=Exclude<Category,'groups'>;
type GalleryItem={event:MatrixEvent;links?:string[]};

function ContactInformation({client,userId}:{client:MatrixClient;userId:string}){
  const bio=useProfileBio(client,userId);
  const [copied,setCopied]=useState('');
  return <section className="contact-information" aria-label="Информация о пользователе">
    <Button variant="plain" className="contact-field contact-handle" aria-label="Копировать Matrix ID" title={userId} onClick={()=>{
      void navigator.clipboard.writeText(userId).then(()=>setCopied('Matrix ID скопирован'),()=>setCopied('Не удалось скопировать Matrix ID'));
    }}>
      <span className="contact-field-icon"><Icon name="account" size={17}/></span>
      <span className="contact-field-value"><span>{userHandle(userId)}</span><small>Имя пользователя</small></span>
      <Icon name="copy" size={17}/>
    </Button>
    {bio.status==='ready'&&bio.value?.trim()&&<div className="contact-field">
      <span className="contact-field-icon"><Icon name="file" size={17}/></span>
      <span className="contact-field-value"><span className="contact-bio">{bio.value}</span><small>О себе</small></span>
    </div>}
    {copied&&<small className="contact-copy-status" role="status">{copied}</small>}
  </section>;
}

export function ConversationDetails({room,client,target,avatar,close,openUser,jump,openDirect,openChat,describe,peer,peerActivity,openBlock,channelActions}:{
  room:Room;client:MatrixClient;target:DetailsTarget;avatar:Parameters<typeof Avatar>[0];close:()=>void;
  openUser:(id:string)=>void;jump:(id:string)=>void;openDirect:(id:string)=>void;openChat:(id:string)=>void;
  channelActions?:{canEdit:boolean;edit:()=>void;muted:boolean;toggleMute:()=>void;discussion?:()=>void};
  peer?:string;peerActivity:ReturnType<typeof useContactActivity>;openBlock:(id:string)=>void;describe:(event:MatrixEvent)=>string;
}){
  const [tab,setTab]=useState<Category>();
  const panel=usePanelWidth('details');
  const [limit,setLimit]=useState(24);
  const [loading,setLoading]=useState(false);
  const [loadError,setLoadError]=useState(false);
  const sentinel=useRef<HTMLDivElement>(null);
  const scroller=useRef<HTMLElement>(null);
  const request=useRef(false);
  const [page,setPage]=useState(0);
  const [linkFeedback,setLinkFeedback]=useState('');
  const closeButton=useRef<HTMLButtonElement>(null);
  const channel=isBroadcastRoom(room);
  const userId=target.kind==='user'?target.userId:peer;
  const memberActivity=useContactActivity(client,userId===peer?undefined:userId);
  useLayoutEffect(()=>{
    scroller.current?.scrollTo(0,0);
    closeButton.current?.focus({preventScroll:true});
  },[userId]);
  const profile=userId?userPresentation(client,room,userId):null;
  const topic=room.currentState.getStateEvents(EventType.RoomTopic,'')?.getContent().topic;
  const pins=room.currentState.getStateEvents(EventType.RoomPinnedEvents,'')?.getContent().pinned;
  const peers=directPeers(client);
  const direct=!!userId&&peer===userId;
  const canContact=!!userId&&!direct&&userId!==client.getUserId();
  const media:Partial<Record<MediaCategory,GalleryItem[]>>={};
  for(const event of room.getLiveTimeline().getEvents().slice().reverse()){
    const sender=event.getSender();
    if(client.isUserIgnored(sender??'')||(userId&&!direct&&sender!==userId)||event.isRedacted()||event.isDecryptionFailure())continue;
    const kind=profileMediaKind(event);
    if(kind)(media[kind]??=[]).push({event});
    const links=messageLinks(event);
    if(links.length)(media.links??=[]).push({event,links});
  }
  const groups=userId?client.getVisibleRooms().filter(candidate=>
    candidate.getMyMembership()==='join'&&!candidate.isSpaceRoom()&&
      candidate.getMember(userId)?.membership==='join'&&!roomPresentation(client,candidate,peers).peer
  ).sort((a,b)=>a.name.localeCompare(b.name,'ru')):[];
  const available=categories.filter(([id])=>id==='groups'?groups.length>0:!!media[id]?.length);
  const activeTab=available.find(([id])=>id===tab)?.[0]??available[0]?.[0];
  const gallery=activeTab&&activeTab!=='groups'?media[activeTab]??[]:[];
  const canShowMore=gallery.length>limit;
  const canFetchEarlier=!!room.oldState.paginationToken&&(activeTab!=='groups'||available.length===1);
  useEffect(()=>{
    setLimit(24);
    if(activeTab&&activeTab!=='groups')setTab(current=>current??activeTab);
  },[activeTab,userId]);
  const loadOlder=useCallback(()=>{
    const token=room.oldState.paginationToken;
    if(request.current||!token)return;
    const eventCount=room.getLiveTimeline().getEvents().length;
    request.current=true;
    setLoading(true);
    setLoadError(false);
    void client.scrollback(room,50).then(()=>{
      if(room.oldState.paginationToken===token&&room.getLiveTimeline().getEvents().length===eventCount){
        setLoadError(true);
      }else setPage(value=>value+1);
    },()=>setLoadError(true)).finally(()=>{
      request.current=false;
      setLoading(false);
    });
  },[client,room]);
  useEffect(()=>{
    const marker=sentinel.current;
    if(!marker||loading||loadError&&!canShowMore)return;
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      if(canShowMore)setLimit(value=>value+24);
      else loadOlder();
    },{root:scroller.current,rootMargin:'0px 0px 80px'});
    observer.observe(marker);
    return ()=>observer.disconnect();
  },[activeTab,canFetchEarlier,canShowMore,limit,loading,loadError,loadOlder,page,userId]);
  const style=panel.width===null?undefined:{'--details-width':panel.width+'px'} as CSSProperties;

  return <div className="conversation-details-shell" style={style}>
   <ChatListResize {...panel}/>
   <aside ref={scroller} id="conversation-details" className="conversation-details glass" aria-label={profile?'Профиль собеседника':channel?'О канале':'О чате'}
    onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented){event.stopPropagation();close()}}}>
    <header><button ref={closeButton} type="button" className="icon-button" aria-label="Закрыть панель" title="Закрыть панель" onClick={close}><Icon name="close"/></button>
      <h2>{profile?'Профиль':channel?'О канале':'О чате'}</h2>
      {channelActions?.canEdit&&!profile&&<IconButton icon="edit" label="Настройки канала" onClick={channelActions.edit}/>}
      {canContact&&<IconButton icon="ban" label={client.getIgnoredUsers().includes(userId)?'Разблокировать пользователя':'Заблокировать пользователя'} onClick={()=>openBlock(userId)}/>}
    </header>
    <div className="details-identity"><Avatar {...(profile??avatar)}/><h3>{profile?.name??room.name}</h3>
      {userId?<ContactActivity activity={userId===peer?peerActivity:memberActivity}/>:!avatar.saved&&<small>{memberCountLabel(room)}</small>}
      {canContact&&<Button className="contact-message" variant="plain" onClick={()=>openDirect(userId)}><Icon name="chat" size={19}/>Написать</Button>}
    </div>
    {userId&&<ContactInformation key={userId} client={client} userId={userId}/>}
    {!userId&&<>
      {channelActions?<section className="channel-info-card">
       {topic&&<div><Icon name="file"/><span>{topic}<small>Описание</small></span></div>}
       <div><Icon name="link"/><span>{room.getCanonicalAlias()??room.roomId}<small>Ссылка на канал</small></span>
        <IconButton icon="copy" label="Скопировать ссылку" onClick={()=>void navigator.clipboard.writeText('https://matrix.to/#/'+encodeURIComponent(room.getCanonicalAlias()??room.roomId)).then(()=>setLinkFeedback('Ссылка скопирована'),()=>setLinkFeedback('Не удалось скопировать ссылку'))}/></div>
       {linkFeedback&&<small role="status">{linkFeedback}</small>}
       <button type="button" className="channel-info-notifications" role="switch" aria-checked={!channelActions.muted} onClick={channelActions.toggleMute}><Icon name={channelActions.muted?'mute':'bell'}/><span>Уведомления</span><i aria-hidden="true"/></button>
       {channelActions.canEdit&&<button type="button" onClick={channelActions.edit}><Icon name="account"/><span>{memberCountLabel(room)}</span><Icon name="chevron"/></button>}
       {channelActions.discussion&&<button type="button" onClick={channelActions.discussion}><Icon name="chat"/><span>Группа обсуждения</span><Icon name="chevron"/></button>}
      </section>:typeof topic==='string'&&topic&&<p className="details-topic">{topic}</p>}
      {Array.isArray(pins)&&pins.length>0&&<details><summary>Закрепы · {pins.length}</summary><ul>
        {pins.filter((id):id is string=>typeof id==='string').map(id=>{
          const event=room.findEventById(id);
          return <li key={id}><button type="button" onClick={()=>jump(id)}>{event?describe(event):'Перейти к сообщению'}</button></li>;
        })}
      </ul></details>}
      {!channel&&!avatar.saved&&<details><summary>Участники · {room.getJoinedMemberCount()}</summary><ul>
        {room.getJoinedMembers().map(member=><li key={member.userId}>
          <button type="button" className="person-row" onClick={()=>openUser(member.userId)}>
            <Avatar {...userPresentation(client,room,member.userId)}/><span><strong>{member.name}</strong><small>{member.userId}</small></span>
          </button>
        </li>)}
      </ul></details>}
    </>}
    <section className="conversation-gallery" aria-label={profile?'Общий контент':'Вложения'}>
      {available.length>0&&<div className="gallery-tabs" role="group" aria-label="Категории медиа">
        {available.map(([id,label])=>
          <button key={id} type="button" aria-pressed={activeTab===id} onClick={()=>setTab(id)}>{label}</button>
        )}
      </div>}
      {activeTab==='groups'&&canFetchEarlier&&<div ref={sentinel} className="gallery-sentinel" aria-hidden="true"/>}
      {activeTab==='groups'?<>
        {groups.map(group=><button type="button" className="person-row" key={group.roomId} onClick={()=>openChat(group.roomId)}>
          <Avatar {...roomPresentation(client,group,peers).avatar}/><span><strong>{group.name}</strong></span>
        </button>)}
      </>:activeTab&&
        <div key={activeTab+':'+userId} className="gallery-items" data-visual={activeTab==='visual'||activeTab==='gif'}>
          {gallery.slice(0,limit).map(({event,links})=>{
            const id=event.getId();
            const go=id?()=>jump(id):undefined;
            return <article key={id}>
              {links?<><div className="gallery-links">{links.map(url=><a key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}</div>
                {go&&<IconButton icon="chat" type="button" label="К сообщению" title="К сообщению" onClick={go}/>}</>:
                <Attachment event={event} client={client} gallery jump={go} sender={event.getSender()?userPresentation(client,room,event.getSender()!).name:undefined}/>}
            </article>;
          })}
        </div>}
      {!available.length&&!loading&&!canFetchEarlier&&<p role="status" className="gallery-empty">Общих медиа пока нет</p>}
      {activeTab!=='groups'&&(canShowMore||canFetchEarlier)&&<div ref={sentinel} className="gallery-sentinel" aria-hidden="true"/>}
      {loading&&<small role="status" className="gallery-history-status">Загрузка…</small>}
      {loadError&&canFetchEarlier&&<div role="alert" className="gallery-history-status">Не удалось загрузить вложения <Button onClick={loadOlder}>Повторить</Button></div>}
    </section>
   </aside>
  </div>;
}
