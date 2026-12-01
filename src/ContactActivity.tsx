import {useEffect,useState} from 'react';
import {UserEvent,type MatrixClient,type MatrixEvent,type User} from 'matrix-js-sdk';

type Activity={online:boolean;lastSeen?:number};
type Presence=Awaited<ReturnType<MatrixClient['getPresence']>>;
const day=new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'2-digit',year:'numeric'});
const time=new Intl.DateTimeFormat('ru',{hour:'2-digit',minute:'2-digit'});

function readActivity({presence,last_active_ago:ago}:Presence,receivedAt:number):Activity|undefined{
  if(presence==='online')return {online:true};
  if(typeof ago==='number'&&Number.isFinite(ago)&&ago>=0&&ago<receivedAt)return {online:false,lastSeen:receivedAt-ago};
}

function syncedActivity(user:User|null|undefined){
  return user?.events.presence?readActivity(user.events.presence.getContent(),user.lastPresenceTs):undefined;
}

export function useContactActivity(client:MatrixClient|null,userId?:string){
  const [fallback,setFallback]=useState<{client:MatrixClient;userId:string;activity?:Activity}>();
  useEffect(()=>{
    if(!client||!userId)return;
    let active=true;
    const onPresence=(_event:MatrixEvent|undefined,user:User)=>{
      if(user.userId===userId)setFallback({client,userId,activity:syncedActivity(user)});
    };
    client.on(UserEvent.LastPresenceTs,onPresence);
    const presenceEvent=client.getUser(userId)?.events.presence;
    if(!syncedActivity(client.getUser(userId))){
      void client.getPresence(userId).then(value=>{
        if(active&&client.getUser(userId)?.events.presence===presenceEvent)setFallback({client,userId,activity:readActivity(value,Date.now())});
      }).catch(()=>{});
    }
    return ()=>{active=false;client.off(UserEvent.LastPresenceTs,onPresence)};
  },[client,userId]);
  if(!client||!userId)return;
  return syncedActivity(client.getUser(userId))??
    (fallback?.client===client&&fallback.userId===userId?fallback.activity:undefined);
}

function formatLastSeen(timestamp:number){
  const seen=new Date(timestamp);
  const date=new Date();
  for(const prefix of ['','вчера ','позавчера ']){
    if(seen.toDateString()===date.toDateString())return prefix+time.format(seen);
    date.setDate(date.getDate()-1);
  }
  return day.format(seen);
}

export function ContactActivity({activity}:{activity?:Activity}){
  const lastSeen=activity?.lastSeen===undefined?null:formatLastSeen(activity.lastSeen);
  return <small className="contact-activity" data-online={activity?.online}>
    {activity?.online?'В сети':lastSeen?<><span className="contact-activity-prefix">Был(-а) онлайн </span><span>{lastSeen}</span></>:'Время активности недоступно'}
  </small>;
}
