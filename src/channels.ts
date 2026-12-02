import {EventStatus, EventType, type TimelineEvents, RoomEvent, type MatrixClient, type MatrixEvent, type Room} from 'matrix-js-sdk';
import {albumPart} from './albums';
import {isBroadcastRoom} from './roomPresentation';

export const discussionType = 'ru.mangokokos.larpgram.discussion';
const discussionCache = 'ru.mangokokos.larpgram.channel_discussions';
export const forwardedField = 'ru.mangokokos.larpgram.forwarded';
export const mirrorField = 'ru.mangokokos.larpgram.comment_id';
const legacyReference = 'ru.mangokokos.larpgram.comment';
export const reactionPolicyType = 'ru.mangokokos.larpgram.reactions';
export type ReactionPolicy = {mode: 'all' | 'selected' | 'off'; keys: string[]};

declare module 'matrix-js-sdk/lib/@types/event.js' {
 interface StateEvents {
  'ru.mangokokos.larpgram.discussion': {room: string | null};
  'ru.mangokokos.larpgram.reactions': ReactionPolicy;
 }
 interface AccountDataEvents {
  'ru.mangokokos.larpgram.channel_discussions': Record<string, string>;
 }
}

export function discussionRoomId(client: MatrixClient, channel: Room) {
 const shared = channel.currentState.getStateEvents(discussionType, '');
 if (shared) return validRoomId(shared.getContent().room);
 const cached = validRoomId(client.getAccountData(discussionCache)?.getContent()[channel.roomId]);
 if (cached) return cached;
 return channel.getLiveTimeline().getEvents().map(post => validRoomId(post.getContent()[legacyReference]?.room))
  .find(Boolean);
}

function validRoomId(value: unknown): string | undefined {
 return typeof value === 'string' && value.startsWith('!') ? value : undefined;
}

export function commentReference(client: MatrixClient, channel: Room, post: MatrixEvent) {
 const legacy = post.getContent()[legacyReference];
 const originalRoom = validRoomId(legacy?.room);
 if (originalRoom && typeof legacy.id === 'string') return {roomId: originalRoom, key: legacy.id};
 const roomId = discussionRoomId(client, channel);
 const key = post.getId();
 if (roomId && key?.startsWith('$')) return {roomId, key};
}

export function reactionPolicy(room: Room): ReactionPolicy {
 const content = room.currentState.getStateEvents(reactionPolicyType, '')?.getContent();
 const mode = content?.mode;
 const keys = Array.isArray(content?.keys) ? content.keys.filter((key: unknown): key is string => typeof key === 'string') : [];
 return {mode: mode === 'selected' || mode === 'off' ? mode : 'all', keys};
}

function reactionIdentity(key: string) {
 return key.startsWith('mxc://') ? key : key.normalize('NFC').replaceAll('\ufe0f', '');
}

export function allowsReaction(policy: ReactionPolicy, key: string) {
 return policy.mode === 'all' || policy.mode === 'selected' && policy.keys.some(item => reactionIdentity(item) === reactionIdentity(key));
}

export function canEditChannel(room: Room, userId: string) {
 return (room.getMember(userId)?.powerLevel ?? 0) >= 50 ||
  [EventType.RoomName, EventType.RoomTopic, EventType.RoomAvatar, EventType.RoomPowerLevels, discussionType, reactionPolicyType]
  .some(type => room.currentState.maySendStateEvent(type, userId));
}

export async function enableSubscriberReactions(client: MatrixClient, room: Room) {
 if (!room.currentState.maySendStateEvent(EventType.RoomPowerLevels, client.getSafeUserId())) return;
 const levels = await client.getStateEvent(room.roomId, EventType.RoomPowerLevels, '');
 const events = {...levels.events};
 let changed = false;
 for (const type of [EventType.Reaction, EventType.RoomRedaction]) {
  if (events[type] !== undefined) continue;
  events[type] = 0;
  changed = true;
 }
 if (changed) await client.sendStateEvent(room.roomId, EventType.RoomPowerLevels, {...levels, events}, '');
}

export function findMirror(discussion: Room, key: string) {
 return discussion.getLiveTimeline().getEvents().find(event =>
  !event.isRedacted() && !event.status && event.getContent()[mirrorField] === key);
}

export async function resolveMirror(client: MatrixClient, discussion: Room, key: string) {
 let root = findMirror(discussion, key);
 for (let page = 0; !root && page < 12 && discussion.oldState.paginationToken; page++) {
  await client.scrollback(discussion, 50);
  root = findMirror(discussion, key);
 }
 return root;
}

function canMirror(post: MatrixEvent) {
 const type = post.getType();
 return (type === EventType.RoomMessage || type === EventType.Sticker) &&
  !post.isRedacted() && !post.isDecryptionFailure() &&
  !post.isRelation() && (albumPart(post)?.index ?? 1) === 1;
}

export function copyPostContent(post: MatrixEvent) {
 const type = post.getType();
 if (type !== EventType.RoomMessage && type !== EventType.Sticker) return;
 const original = post.getContent();
 if (typeof original.body !== 'string') return;
 const content = {...original, body: original.body};
 const base = content as Record<string, unknown>;
 delete base['m.relates_to'];
 delete base['m.mentions'];
 delete base[mirrorField];
 delete base[legacyReference];
 return {type: type as EventType.RoomMessage | EventType.Sticker, content: content as TimelineEvents[typeof type]};
}

export async function mirrorChannelPost(client: MatrixClient, channel: Room, post: MatrixEvent) {
 const roomId = discussionRoomId(client, channel);
 const id = post.getId();
 if (!roomId || !id?.startsWith('$') || !canMirror(post)) return;
 const discussion = client.getRoom(roomId);
 const userId = client.getSafeUserId();
 if (!discussion || discussion.getMyMembership() !== 'join' ||
     !discussion.currentState.maySendEvent(post.getType(), userId) ||
     channel.hasEncryptionStateEvent() && !discussion.hasEncryptionStateEvent()) return;
 const existing = findMirror(discussion, id);
 if (existing) return existing.getId();
 const copied = copyPostContent(post);
 if (!copied) return;
 const content = {...copied.content, [mirrorField]: id};
 const result = await client.sendEvent(roomId, copied.type, content, 'larpgram-discussion-' + id);
 return result.event_id;
}

export function observeChannelPosts(client: MatrixClient) {
 const pending = new Map<string, Promise<string | undefined>>();
 function onSent(post: MatrixEvent, room: Room, oldId?: string, oldStatus?: EventStatus | null) {
  const id = post.getId();
  if (!oldStatus || !id || pending.has(id) || !isBroadcastRoom(room) ||
      post.getSender() !== client.getUserId() ||
      (post.status !== EventStatus.SENT && post.status !== null)) return;
  const task = mirrorChannelPost(client, room, post);
  pending.set(id, task);
  void task.catch(error => console.warn('Channel discussion copy could not be sent', error))
   .finally(() => pending.delete(id));
 }
 client.on(RoomEvent.LocalEchoUpdated, onSent);
 return () => { client.off(RoomEvent.LocalEchoUpdated, onSent); };
}
