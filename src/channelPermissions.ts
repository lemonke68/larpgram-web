import type {RoomPowerLevelsEventContent} from 'matrix-js-sdk/lib/@types/state_events';

export const assistantLevel = 50;
export const administratorLevel = 90;
const ownerLevel = 100;
const roleVersion = 'ru.mangokokos.larpgram.channel_roles';

export const assistantRights = {
 publish: {fields: [], events: ['m.room.message', 'm.room.encrypted', 'm.sticker', 'm.poll.start', 'm.poll.end', 'org.matrix.msc3381.poll.start', 'org.matrix.msc3381.poll.end']},
 pin: {fields: [], events: ['m.room.pinned_events']},
 removePosts: {fields: ['redact'], events: []},
 invite: {fields: ['invite'], events: []},
 moderateMembers: {fields: ['kick', 'ban'], events: []},
 editProfile: {fields: [], events: ['m.room.name', 'm.room.avatar', 'm.room.topic']},
} as const;

export type AssistantRight = keyof typeof assistantRights;
export type AssistantRights = Record<AssistantRight, boolean>;
export type ChannelRole = 'owner' | 'administrator' | 'assistant' | 'subscriber';
export type ChannelPower = RoomPowerLevelsEventContent & {[roleVersion]?: number};

export const assistantDefaults: AssistantRights = {
 publish: true, pin: true, removePosts: false, invite: false, moderateMembers: false, editProfile: false,
};

export function channelRole(power: number, creator: boolean): ChannelRole {
 if (creator || power >= 150) return 'owner';
 if (power >= administratorLevel) return 'administrator';
 if (power >= assistantLevel) return 'assistant';
 return 'subscriber';
}

export function configuredChannelRoles(power: ChannelPower) {
 return power[roleVersion] === 1;
}

export function getAssistantRights(power: ChannelPower): AssistantRights {
 if (!configuredChannelRoles(power)) return {...assistantDefaults};
 const active = (right: AssistantRight) => {
  const {events, fields} = assistantRights[right];
  return events.every(type => (power.events?.[type] ?? administratorLevel) <= assistantLevel) &&
   fields.every(field => (power[field] ?? administratorLevel) <= assistantLevel);
 };
 return {
  publish: active('publish'), pin: active('pin'), removePosts: active('removePosts'),
  invite: active('invite'), moderateMembers: active('moderateMembers'), editProfile: active('editProfile'),
 };
}

export function configureChannelRoles(current: ChannelPower, rights: AssistantRights): ChannelPower {
 const events = {...current.events};
 const updated = {...current, events, [roleVersion]: 1, users_default: 0,
  events_default: administratorLevel, state_default: administratorLevel};
 for (const right of Object.keys(assistantRights) as AssistantRight[]) {
  const level = rights[right] ? assistantLevel : administratorLevel;
  for (const type of assistantRights[right].events) events[type] = level;
  for (const field of assistantRights[right].fields) updated[field] = level;
 }
 for (const type of ['m.room.power_levels', 'm.room.tombstone', 'm.room.server_acl', 'm.room.encryption']) {
  events[type] = Math.max(events[type] ?? 0, ownerLevel);
 }
 for (const type of ['m.reaction', 'm.room.redaction', 'm.poll.response', 'org.matrix.msc3381.poll.response']) {
  events[type] ??= 0;
 }
 return updated;
}

export function canAssignChannelRole(actor: ChannelRole, actorPower: number, target: ChannelRole, targetPower: number) {
 return actor === 'owner' && target !== 'owner' && targetPower < actorPower;
}

export function assignedChannelPower(role: Exclude<ChannelRole, 'owner'>) {
 return role === 'administrator' ? administratorLevel : role === 'assistant' ? assistantLevel : undefined;
}
