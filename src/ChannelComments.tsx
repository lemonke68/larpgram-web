import {useEffect, useRef, useState} from 'react';
import {EventType, MsgType, RelationType, RoomEvent, ThreadEvent, type MatrixClient, type MatrixEvent, type Room} from 'matrix-js-sdk';
import {Attachment, mediaKind} from './Attachment';
import {Avatar} from './Avatar';
import {Button, IconButton} from './Controls';
import {Icon} from './Icon';
import {commentReference, findMirror, mirrorChannelPost, resolveMirror} from './channels';
import {userPresentation} from './roomPresentation';

export function PostCommentsButton({client, channel, post, open}: {
 client: MatrixClient; channel: Room; post: MatrixEvent; open: (post: MatrixEvent, trigger: HTMLButtonElement) => void;
}) {
 const ref = commentReference(client, channel, post);
 if (!ref) return null;
 const discussion = client.getRoom(ref.roomId);
 const root = discussion && findMirror(discussion, ref.key);
 const summary = root?.getServerAggregatedRelation<{count?: number}>(RelationType.Thread);
 const thread = root && discussion?.getThread(root.getId()!);
 const loaded = (thread?.events ?? discussion?.getLiveTimeline().getEvents())?.filter(event => root && event.getId() !== root.getId() && event.threadRootId === root.getId() && !event.isRedacted());
 const count = Math.max(summary?.count ?? 0, loaded?.length ?? 0);
 const authors = [...new Set(loaded?.slice().reverse().map(event => event.getSender()).filter((id): id is string => !!id))].slice(0, 3);
 return <button type="button" className="channel-comments-button" onClick={event => open(post, event.currentTarget)}>
  {discussion && authors.length ? <span className="channel-comment-avatars">{authors.map(id => <Avatar key={id} {...userPresentation(client, discussion, id)}/>)}</span>
   : <Icon name="chat" size={18}/>}
  <span>{count ? commentCount(count) : 'Оставить комментарий'}</span><Icon name="chevron" size={17}/>
 </button>;
}

const plural = new Intl.PluralRules('ru');
function commentCount(count: number) {
 const form = plural.select(count);
 return count + ' ' + (form === 'one' ? 'комментарий' : form === 'few' ? 'комментария' : 'комментариев');
}

export function ChannelComments({client, channel, post, close, openGroup, describe}: {
 client: MatrixClient; channel: Room; post: MatrixEvent; close: () => void;
 openGroup: (id: string) => void; describe: (event: MatrixEvent) => string;
}) {
 const reference = commentReference(client, channel, post);
 const discussion = reference && client.getRoom(reference.roomId);
 const [rootId, setRootId] = useState<string>();
 const [comments, setComments] = useState<MatrixEvent[]>([]);
 const [older, setOlder] = useState<string>();
 const [loading, setLoading] = useState(true);
 const [error, setError] = useState('');
 const [sending, setSending] = useState(false);
 const [text, setText] = useState('');
 const [reply, setReply] = useState<MatrixEvent>();
 const [reload, setReload] = useState(0);
 const back = useRef<HTMLButtonElement>(null);
 const viewport = useRef<HTMLDivElement>(null);
 const refKey = reference?.key;
 const myId = client.getSafeUserId();
 const joined = discussion?.getMyMembership() === 'join';
 const canSend = !!rootId && discussion?.currentState.maySendEvent(EventType.RoomMessage, myId);
 const canCreateMirror = joined && channel.currentState.maySendEvent(EventType.RoomMessage, myId) &&
  !!discussion?.currentState.maySendEvent(post.getType(), myId) &&
  (!channel.hasEncryptionStateEvent() || discussion.hasEncryptionStateEvent());

 useEffect(() => { back.current?.focus(); }, []);
 useEffect(() => {
  let active = true;
  if (!discussion || !refKey || !joined) { setLoading(false); return; }
  setLoading(true);
  async function load() {
   const root = await resolveMirror(client, discussion!, refKey!);
   const id = root?.getId();
   if (!active) return;
   setRootId(id);
   if (!id) return;
   const page = await client.relations(discussion!.roomId, id, RelationType.Thread, null, {limit: 30});
   if (!active) return;
   setComments(page.events);
   setOlder(page.nextBatch ?? undefined);
  }
  void load().catch(() => { if (active) setError('Не удалось загрузить комментарии'); })
   .finally(() => { if (active) setLoading(false); });
  return () => { active = false; };
 }, [client, discussion, joined, refKey, reload]);

 useEffect(() => {
  if (!discussion || !rootId) return;
  function onUpdate(event: MatrixEvent) {
   if (event.threadRootId !== rootId || event.getId() === rootId || event.isRedacted()) return;
   const txn = event.getTxnId();
   setComments(current => [...current.filter(item => item.getId() !== event.getId() && (!txn || item.getTxnId() !== txn)), event]);
  }
  function onRedaction(event: MatrixEvent) {
   const id = event.getAssociatedId();
   if (id) setComments(current => current.filter(item => item.getId() !== id));
  }
  const onReply = (_thread: unknown, event: MatrixEvent) => onUpdate(event);
  discussion.on(RoomEvent.Timeline, onUpdate);
  discussion.on(RoomEvent.Redaction, onRedaction);
  discussion.on(ThreadEvent.NewReply, onReply);
  return () => {
   discussion.off(RoomEvent.Timeline, onUpdate);
   discussion.off(RoomEvent.Redaction, onRedaction);
   discussion.off(ThreadEvent.NewReply, onReply);
  };
 }, [discussion, rootId]);
 useEffect(() => { if (!loading && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight; }, [loading]);

 const visible = comments.filter(event => !event.isRedacted() && !client.isUserIgnored(event.getSender() ?? ''))
  .sort((a, b) => a.getTs() - b.getTs());
 async function loadEarlier() {
  if (!rootId || !discussion || !older || sending) return;
  setSending(true);
  try {
   const previous = await client.relations(discussion.roomId, rootId, RelationType.Thread, null, {from: older, limit: 30});
   setComments(current => [...previous.events.filter(event => !current.some(item => item.getId() === event.getId())), ...current]);
   setOlder(previous.nextBatch ?? undefined);
  } catch { setError('Не удалось загрузить предыдущие комментарии'); }
  finally { setSending(false); }
 }
 function retry() { setError(''); setReload(current => current + 1); }

 return <section className="channel-thread" aria-label="Комментарии" onKeyDown={event => {
  if (event.key === 'Escape') { event.preventDefault(); close(); }
 }}>
  <header className="chat-header">
   <button ref={back} type="button" className="icon-button" aria-label="Вернуться в канал" onClick={close}><Icon name="arrowBack"/></button>
   <strong>{visible.length && !older ? commentCount(visible.length) : 'Комментарии'}</strong>
   {joined && <IconButton icon="chat" label="Открыть группу обсуждения" onClick={() => openGroup(discussion!.roomId)}/>}
  </header>
  <div className="channel-thread-origin"><strong>{channel.name}</strong><span>{describe(post)}</span></div>
  <div className="channel-thread-timeline" ref={viewport}>
   <article className="channel-thread-post">
    {mediaKind(post) && <Attachment event={post} client={client}/>}
    {(!mediaKind(post) || post.getContent().body !== post.getContent().filename) && <p>{describe(post)}</p>}
   </article>
   {loading && <p role="status">Загружаем обсуждение…</p>}
   {!loading && !joined && <p role="status">Для просмотра комментариев нужно вступить в группу обсуждения.</p>}
   {!loading && !joined && reference && <Button busy={sending} onClick={async () => {
    setSending(true); setError('');
    try { await client.joinRoom(reference.roomId); retry(); }
    catch { setError('Не удалось вступить. Попросите администратора пригласить вас в группу.'); }
    finally { setSending(false); }
   }}>Вступить в обсуждение</Button>}
   {!loading && joined && !rootId && !error && <p role="status">Ветка для этого поста ещё недоступна.</p>}
   {!loading && joined && !rootId && canCreateMirror && <Button busy={sending} onClick={async () => {
    setSending(true);
    try { await mirrorChannelPost(client, channel, post); retry(); }
    catch { setError('Не удалось создать ветку'); }
    finally { setSending(false); }
   }}>Открыть обсуждение поста</Button>}
   {rootId && !loading && <div className="message-day">{visible.length ? 'Обсуждение' : 'Комментариев пока нет'}</div>}
   {older && <Button busy={sending} onClick={() => void loadEarlier()}>Предыдущие комментарии</Button>}
   {discussion && visible.map(event => {
    const sender = event.getSender() ?? '';
    const original = event.getRelation()?.is_falling_back ? undefined
     : visible.find(item => item.getId() === event.replyEventId);
    return <article className="channel-comment" key={event.getId()} data-own={sender === myId}>
     <Avatar {...userPresentation(client, discussion, sender)}/>
     <div><strong>{discussion.getMember(sender)?.name ?? sender}</strong>
      {original && <blockquote>{describe(original)}</blockquote>}
      {mediaKind(event) && <Attachment event={event} client={client}/>}
      {(!mediaKind(event) || event.getContent().body !== event.getContent().filename) && <p>{describe(event)}</p>}
      <small>{new Date(event.getTs()).toLocaleTimeString('ru', {hour:'2-digit', minute:'2-digit'})}</small>
     </div>
     {canSend && <IconButton icon="reply" label="Ответить на комментарий" onClick={() => setReply(event)}/>}
    </article>;
   })}
  </div>
  {error && <div className="channel-thread-error" role="alert">{error} <button type="button" onClick={retry}>Повторить</button></div>}
  {canSend && discussion && rootId && <form className="channel-comment-composer" onSubmit={async event => {
   event.preventDefault();
   const body = text.trim();
   if (!body || sending) return;
   setSending(true); setError('');
   try {
    await client.sendMessage(discussion.roomId, rootId, {msgtype: MsgType.Text, body,
     ...(reply?.getId() ? {'m.relates_to': {'m.in_reply_to': {event_id: reply.getId()!}}} : {})});
    setText(''); setReply(undefined);
   } catch { setError('Не удалось отправить комментарий'); }
   finally { setSending(false); }
  }}>
   {reply && <div className="channel-comment-reply"><span>{describe(reply)}</span><IconButton icon="close" label="Отменить ответ" onClick={() => setReply(undefined)}/></div>}
   <textarea aria-label="Комментарий" placeholder="Комментарий" rows={1} value={text} onChange={event => setText(event.target.value)}/>
   <IconButton icon="send" label="Отправить комментарий" variant="primary" type="submit" disabled={!text.trim() || sending}/>
  </form>}
 </section>;
}
