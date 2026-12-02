import {useEffect, useRef, useState} from 'react';
import {EventType, JoinRule, Preset, type MatrixClient, type Room} from 'matrix-js-sdk';
import {Avatar, MatrixEmoticon} from './Avatar';
import {Button, IconButton} from './Controls';
import {Icon} from './Icon';
import {ReactionEmojiPicker} from './ReactionEmojiPicker';
import {allowsReaction, discussionRoomId, discussionType, enableSubscriberReactions, reactionPolicy, reactionPolicyType, type ReactionPolicy} from './channels';
import {isMxc, type ImagePack} from './imagePacks';
import {directPeers, isBroadcastRoom, roomPresentation} from './roomPresentation';

export function ReactionMark({value}: {value: string}) {
 return isMxc(value) ? <MatrixEmoticon name="" mxc={value}/> : <>{value}</>;
}

export function ChannelSettings({client, room, packs, close, changed}: {
 client: MatrixClient; room: Room; packs: ImagePack[]; close: () => void; changed: () => void;
}) {
 const dialog = useRef<HTMLDialogElement>(null);
 const [pane, setPane] = useState<'profile' | 'discussion' | 'reactions' | 'members'>('profile');
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [name, setName] = useState(room.name);
 const [topic, setTopic] = useState(String(room.currentState.getStateEvents(EventType.RoomTopic, '')?.getContent().topic ?? ''));
 const [avatar, setAvatar] = useState<File>();
 const [privacy, setPrivacy] = useState(room.getJoinRule() === 'public' ? 'public' : 'invite');
 const [linked, setLinked] = useState(discussionRoomId(client, room));
 const [group, setGroup] = useState(linked ?? '');
 const [groupName, setGroupName] = useState(room.name + ' · Обсуждение');
 const created = useRef<string>(undefined);
 const [policy, setPolicy] = useState(reactionPolicy(room));
 const [picker, setPicker] = useState(false);
 const [invitee, setInvitee] = useState('');
 const user = client.getSafeUserId();
 const may = (type: string) => room.currentState.maySendStateEvent(type, user);
 const peers = directPeers(client);
 const eligible = client.getVisibleRooms().filter(candidate =>
  candidate.roomId !== room.roomId && candidate.getMyMembership() === 'join' &&
  !candidate.isSpaceRoom() && !isBroadcastRoom(candidate) &&
  !roomPresentation(client, candidate, peers).peer &&
  (!room.hasEncryptionStateEvent() || candidate.hasEncryptionStateEvent()));
 useEffect(() => { dialog.current?.showModal(); }, []);

 async function save(task: () => Promise<void>) {
  setBusy(true);
  setError('');
  try { await task(); changed(); }
  catch (failure) { setError(failure instanceof Error ? failure.message : 'Не удалось сохранить настройки'); }
  finally { setBusy(false); }
 }
 function show(target: typeof pane) { setPane(target); setError(''); }
 async function saveDiscussion(roomId: string | null) {
  await client.sendStateEvent(room.roomId, discussionType, {room: roomId}, '');
  setLinked(roomId ?? undefined);
  setGroup(roomId ?? '');
 }
 const reactionLabel: Record<ReactionPolicy['mode'], string> = {
  all: 'Все реакции', selected: 'Только выбранные', off: 'Реакции отключены',
 };
 const heading = {profile: 'Настройки канала', discussion: 'Обсуждение', reactions: 'Реакции', members: 'Подписчики'}[pane];

 return <dialog ref={dialog} className="message-dialog channel-settings" onCancel={event => {
  event.preventDefault();
  if (!busy) { if (pane === 'profile') close(); else show('profile'); }
 }}>
  <header>
   <IconButton icon={pane === 'profile' ? 'close' : 'arrowBack'} label={pane === 'profile' ? 'Закрыть' : 'Назад'} disabled={busy}
    onClick={pane === 'profile' ? close : () => show('profile')}/>
   <h2>{heading}</h2>
  </header>
  {pane === 'profile' && <>
   <form onSubmit={event => {
    event.preventDefault();
    void save(async () => {
     if (may(EventType.RoomName) && name.trim() && room.name !== name.trim()) await client.setRoomName(room.roomId, name.trim());
     if (may(EventType.RoomTopic) && room.currentState.getStateEvents(EventType.RoomTopic, '')?.getContent().topic !== topic)
      await client.setRoomTopic(room.roomId, topic);
     if (avatar && may(EventType.RoomAvatar)) {
      const result = await client.uploadContent(avatar);
      await client.sendStateEvent(room.roomId, EventType.RoomAvatar, {url: result.content_uri}, '');
      setAvatar(undefined);
     }
     if (may(EventType.RoomJoinRules) && ((room.getJoinRule() === 'public') !== (privacy === 'public')))
      await client.sendStateEvent(room.roomId, EventType.RoomJoinRules, {join_rule: privacy === 'public' ? JoinRule.Public : JoinRule.Invite}, '');
     close();
    });
   }}>
    <div className="channel-edit-identity"><Avatar name={room.name} mxc={room.getMxcAvatarUrl()} identity={room.roomId}/>
     {may(EventType.RoomAvatar) && <label>Фото канала<input type="file" accept="image/*" onChange={event => setAvatar(event.target.files?.[0])}/></label>}
    </div>
    <label>Название<input value={name} onChange={event => setName(event.target.value)} disabled={!may(EventType.RoomName)} required maxLength={255}/></label>
    <label>Описание<textarea value={topic} onChange={event => setTopic(event.target.value)} disabled={!may(EventType.RoomTopic)} maxLength={1024}/></label>
    {may(EventType.RoomJoinRules) && <label>Доступ<select value={privacy} onChange={event => setPrivacy(event.target.value)}>
     <option value="invite">По приглашению</option><option value="public">Публичный</option>
    </select></label>}
    <Button type="submit" variant="primary" busy={busy}>Сохранить</Button>
   </form>
   <div className="channel-settings-links">
    {may(discussionType) && <button type="button" disabled={busy} onClick={() => show('discussion')}><Icon name="chat"/>Обсуждение<small>{linked ? client.getRoom(linked)?.name ?? 'Подключено' : 'Не подключено'}</small><Icon name="chevron"/></button>}
    {may(reactionPolicyType) && <button type="button" disabled={busy} onClick={() => show('reactions')}><Icon name="heart"/>Реакции<small>{reactionLabel[policy.mode]}</small><Icon name="chevron"/></button>}
    <button type="button" disabled={busy} onClick={() => show('members')}><Icon name="account"/>Подписчики<small>{room.getJoinedMemberCount()}</small><Icon name="chevron"/></button>
   </div>
  </>}
  {pane === 'discussion' && <div className="channel-settings-content">
   {linked && <p>Подключена группа «{client.getRoom(linked)?.name ?? linked}».</p>}
   <label>Группа обсуждения<select value={group} onChange={event => setGroup(event.target.value)}>
    <option value="">Выберите группу</option>
    {linked && !eligible.some(candidate => candidate.roomId === linked) && <option value={linked}>{client.getRoom(linked)?.name ?? linked}</option>}
    {eligible.map(candidate => <option key={candidate.roomId} value={candidate.roomId}>{candidate.name}</option>)}
   </select></label>
   <Button variant="primary" busy={busy} disabled={!group || group === linked} onClick={() => void save(() => saveDiscussion(group))}>Подключить группу</Button>
   <form onSubmit={event => {
    event.preventDefault();
    void save(async () => {
     if (!created.current) {
      const result = await client.createRoom({
       name: groupName.trim(), preset: Preset.PrivateChat, is_direct: false,
       invite: room.getJoinedMembers().filter(member => member.userId !== user).map(member => member.userId),
       initial_state: room.hasEncryptionStateEvent() ? [{type: EventType.RoomEncryption, state_key: '', content: {algorithm: 'm.megolm.v1.aes-sha2'}}] : [],
      });
      created.current = result.room_id;
     }
     await saveDiscussion(created.current);
     created.current = undefined;
    });
   }}>
    <label>Название новой группы<input value={groupName} onChange={event => setGroupName(event.target.value)} maxLength={255} required/></label>
    <Button type="submit" busy={busy} disabled={!groupName.trim()}>Создать и подключить</Button>
   </form>
   {linked && <Button disabled={busy} onClick={() => void save(() => saveDiscussion(null))}>Отключить обсуждение</Button>}
  </div>}
  {pane === 'reactions' && <form onSubmit={event => {
   event.preventDefault();
   void save(async () => {
    if (policy.mode !== 'off') await enableSubscriberReactions(client, room);
    await client.sendStateEvent(room.roomId, reactionPolicyType, policy, '');
    show('profile');
   });
  }}>
   <fieldset><legend>Доступные реакции</legend>
    {(['all', 'selected', 'off'] as const).map(mode => <label className="channel-radio" key={mode}>
     <input type="radio" name="reaction-policy" checked={policy.mode === mode} onChange={() => setPolicy({...policy, mode})}/>{reactionLabel[mode]}
    </label>)}
   </fieldset>
   {policy.mode === 'selected' && <>
    <div className="channel-selected-reactions">{policy.keys.map(key => <button key={key} type="button" aria-label={'Убрать реакцию ' + key} onClick={() => setPolicy({...policy, keys: policy.keys.filter(item => item !== key)})}><ReactionMark value={key}/> ×</button>)}</div>
    {picker ? <ReactionEmojiPicker packs={packs} disabled={busy} pressed={key => allowsReaction(policy, key)} onBack={() => setPicker(false)}
     onSelect={key => { if (!allowsReaction(policy, key)) setPolicy({...policy, keys: [...policy.keys, key]}); }}/>
     : <Button onClick={() => setPicker(true)}>Добавить реакции</Button>}
   </>}
   <Button type="submit" variant="primary" busy={busy} disabled={policy.mode === 'selected' && !policy.keys.length}>Сохранить</Button>
  </form>}
  {pane === 'members' && <div className="channel-settings-content">
   {room.currentState.maySendStateEvent(EventType.RoomPowerLevels, user) && <form onSubmit={event => {
    event.preventDefault();
    void save(async () => { await client.invite(room.roomId, invitee.trim()); setInvitee(''); });
   }}>
    <label>Пригласить по Matrix ID<input value={invitee} onChange={event => setInvitee(event.target.value)} required placeholder="@имя:сервер"/></label>
    <Button type="submit" busy={busy}>Пригласить</Button>
   </form>}
   <ul className="channel-member-list">{room.getJoinedMembers().map(member => <li key={member.userId}>
    <Avatar name={member.name} identity={member.userId} mxc={member.getMxcAvatarUrl()}/>
    <span>{member.name}<small>{member.userId}</small></span>
    {room.currentState.maySendStateEvent(EventType.RoomPowerLevels, user) && member.userId !== user &&
     (room.getMember(user)?.powerLevel ?? 0) > member.powerLevel && <Button disabled={busy}
      onClick={() => void save(async () => { await client.setPowerLevel(room.roomId, member.userId, member.powerLevel >= 50 ? undefined : 50); })}>
      {member.powerLevel >= 50 ? 'Снять права' : 'Назначить модератором'}</Button>}
   </li>)}</ul>
  </div>}
  {error && <p role="alert" className="error">{error}</p>}
 </dialog>;
}
