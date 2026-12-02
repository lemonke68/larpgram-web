import {useState} from 'react';
import {EventType, type MatrixClient, type Room} from 'matrix-js-sdk';
import {Avatar} from './Avatar';
import {Button} from './Controls';
import {
 assignedChannelPower, assistantRights, canAssignChannelRole, channelRole, configureChannelRoles,
 configuredChannelRoles, getAssistantRights, type AssistantRight, type ChannelPower, type ChannelRole,
} from './channelPermissions';

const labels: Record<ChannelRole, string> = {
 owner:'Владелец', administrator:'Администратор', assistant:'Помощник', subscriber:'Подписчик',
};
const groups: Record<ChannelRole, string> = {
 owner:'Владельцы', administrator:'Администраторы', assistant:'Помощники', subscriber:'Подписчики',
};
const rightLabels: Record<AssistantRight, string> = {
 publish:'Публиковать посты и править свои', pin:'Закреплять посты', removePosts:'Удалять чужие посты',
 invite:'Приглашать подписчиков', moderateMembers:'Удалять и блокировать подписчиков', editProfile:'Менять название, описание и фото',
};

function creator(room: Room, userId: string) {
 const creation = room.currentState.getStateEvents(EventType.RoomCreate, '');
 const additional = creation?.getContent().additional_creators;
 return creation?.getSender() === userId || room.getCreator() === userId ||
  Array.isArray(additional) && additional.includes(userId);
}

function rolePower(room: Room, userId: string, level: number) {
 return creator(room,userId) && Number(room.getVersion()) >= 12 ? Number.MAX_SAFE_INTEGER : level;
}

export function ChannelMembers({client, room, busy, save}: {
 client: MatrixClient; room: Room; busy: boolean; save: (task: () => Promise<void>) => Promise<void>;
}) {
 const user = client.getSafeUserId();
 const power: ChannelPower = room.currentState.getStateEvents(EventType.RoomPowerLevels, '')?.getContent() ?? {};
 const myPower = rolePower(room, user, room.getMember(user)?.powerLevel ?? power.users_default ?? 0);
 const myRole = channelRole(myPower, creator(room, user));
 const manage = myRole === 'owner' && room.currentState.maySendStateEvent(EventType.RoomPowerLevels, user);
 const configured = configuredChannelRoles(power);
 const [rights, setRights] = useState(() => getAssistantRights(power));
 const [invitee, setInvitee] = useState('');
 const [search, setSearch] = useState('');
 const [target, setTarget] = useState<string>();
 const [selection, setSelection] = useState<Exclude<ChannelRole, 'owner'>>('subscriber');
 const [remove, setRemove] = useState<string>();
 const matches = room.getJoinedMembers().filter(member =>
  [member.name, member.userId].some(text => text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));

 async function setRole(id: string) {
  const latest: ChannelPower = await client.getStateEvent(room.roomId, EventType.RoomPowerLevels, '');
  const targetPower = latest.users?.[id] ?? latest.users_default ?? 0;
  const actorPower = latest.users?.[user] ?? latest.users_default ?? 0;
  const actor = channelRole(actorPower, creator(room, user));
  const effectivePower = rolePower(room,user,actorPower);
  if (!configuredChannelRoles(latest) || !canAssignChannelRole(actor, effectivePower, channelRole(targetPower, creator(room,id)), targetPower) ||
      id === user || room.getMember(id)?.membership !== 'join') throw Error('Права участника изменились. Откройте список заново.');
  const users = {...latest.users};
  const nextLevel = assignedChannelPower(selection);
  if (nextLevel === undefined) delete users[id];
  else users[id] = nextLevel;
  await client.sendStateEvent(room.roomId,EventType.RoomPowerLevels,{...latest,users},'');
  setTarget(undefined);
 }

 return <div className="channel-settings-content">
  <p>Ваша роль · <strong>{labels[myRole]}</strong></p>
  {manage && <form onSubmit={event => {
   event.preventDefault();
   void save(async () => {
    const latest: ChannelPower = await client.getStateEvent(room.roomId, EventType.RoomPowerLevels, '');
    await client.sendStateEvent(room.roomId, EventType.RoomPowerLevels, configureChannelRoles(latest, rights), '');
   });
  }}>
   {!configured && <p>Примените схему, чтобы управлять ролями. Выбранные права применятся и к существующим помощникам.</p>}
   <fieldset><legend>Права помощников</legend>
    {(Object.keys(assistantRights) as AssistantRight[]).map(right => <label className="channel-radio" key={right}>
     <input type="checkbox" checked={rights[right]} disabled={busy} onChange={event => setRights({...rights, [right]:event.target.checked})}/>
     {rightLabels[right]}
    </label>)}
   </fieldset>
   <Button type="submit" variant="primary" busy={busy}>{configured?'Сохранить права помощников':'Применить схему ролей'}</Button>
  </form>}
  {myPower >= (power.invite ?? 0) && <form onSubmit={event => {
   event.preventDefault();
   void save(async () => { await client.invite(room.roomId, invitee.trim()); setInvitee(''); });
  }}>
   <label>Пригласить по Matrix ID<input value={invitee} onChange={event => setInvitee(event.target.value)} required placeholder="@имя:сервер"/></label>
   <Button type="submit" busy={busy}>Пригласить</Button>
  </form>}
  <label>Найти участника<input type="search" value={search} onChange={event => setSearch(event.target.value)}/></label>
  {(['owner','administrator','assistant','subscriber'] as const).map(role => {
   const members = matches.filter(member => channelRole(member.powerLevel, creator(room,member.userId)) === role);
   return members.length > 0 && <section key={role} aria-label={groups[role]}><h3>{groups[role]} · {members.length}</h3>
    <ul className="channel-member-list">{members.map(member => {
     const change = manage && configured && member.userId !== user && canAssignChannelRole(myRole,myPower,role,member.powerLevel);
     const kick = myPower >= (power.kick ?? 50) && myPower > member.powerLevel && role !== 'owner';
     const ban = myPower >= (power.ban ?? 50) && myPower > member.powerLevel && role !== 'owner';
     return <li key={member.userId} className="channel-role-member">
      <Avatar name={member.name} identity={member.userId} mxc={member.getMxcAvatarUrl()}/>
      <span>{member.name}<small>{member.userId}</small></span>
      {change && <Button disabled={busy} onClick={() => {
       setRemove(undefined); setSelection(role as Exclude<ChannelRole, 'owner'>); setTarget(member.userId);
      }}>Изменить роль</Button>}
      {(kick || ban) && member.userId !== user && <Button disabled={busy} onClick={() => {setTarget(undefined);setRemove(member.userId);}}>Действия</Button>}
      {target === member.userId && change && <div className="channel-role-actions">
       <label>Роль<select value={selection} onChange={event => setSelection(event.target.value as typeof selection)}>
        <option value="subscriber">Подписчик</option><option value="assistant">Помощник</option><option value="administrator">Администратор</option>
       </select></label>
       <Button busy={busy} variant="primary" disabled={selection===role} onClick={() => void save(() => setRole(member.userId))}>Сохранить роль</Button>
       <Button disabled={busy} onClick={() => setTarget(undefined)}>Отмена</Button>
      </div>}
      {remove === member.userId && <div className="channel-role-actions">
       {kick && <Button busy={busy} onClick={() => void save(async () => {await client.kick(room.roomId, member.userId); setRemove(undefined);})}>Удалить из канала</Button>}
       {ban && <Button busy={busy} variant="danger" onClick={() => void save(async () => {await client.ban(room.roomId, member.userId); setRemove(undefined);})}>Заблокировать</Button>}
       <Button disabled={busy} onClick={() => setRemove(undefined)}>Отмена</Button>
      </div>}
     </li>;
    })}</ul>
   </section>;
  })}
 </div>;
}
