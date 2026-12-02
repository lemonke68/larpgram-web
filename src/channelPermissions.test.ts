import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
 administratorLevel, assistantDefaults, assistantLevel, canAssignChannelRole, channelRole,
 configureChannelRoles, configuredChannelRoles, getAssistantRights,
} from './channelPermissions.ts';

test('legacy channels stay untouched until the owner applies the role scheme', () => {
 const existing = {events_default:100, state_default:50, users:{'@owner:test':100,'@legacy-admin:test':100},
  events:{'com.example.custom':105,'m.room.server_acl':150}};
 assert.equal(configuredChannelRoles(existing),false);
 const next = configureChannelRoles(existing, assistantDefaults);
 assert.deepEqual(next.users,existing.users);
 assert.equal(next.events?.['com.example.custom'],105);
 assert.equal(next.events?.['m.room.server_acl'],150);
 assert.equal(existing.events_default,100);
});

test('assistant rights set Matrix event thresholds for both plain and encrypted posts', () => {
 const rights = {...assistantDefaults,publish:false,removePosts:true,invite:true};
 const power = configureChannelRoles({},rights);
 assert.deepEqual(getAssistantRights(power),rights);
 assert.equal(power.events?.['m.room.message'],administratorLevel);
 assert.equal(power.events?.['m.room.encrypted'],administratorLevel);
 assert.equal(power.events?.['m.room.pinned_events'],assistantLevel);
 assert.equal(power.invite,assistantLevel);
 assert.equal(power.redact,assistantLevel);
 assert.equal(power.events?.['m.reaction'],0);
 assert.equal(power.events?.['m.room.power_levels'],100);
 assert.equal(power.events?.['m.room.tombstone'],100);
});

test('only an owner may assign a lower role and creators are protected', () => {
 assert.equal(channelRole(100,true),'owner');
 assert.equal(channelRole(100,false),'administrator');
 assert.equal(channelRole(90,false),'administrator');
 assert.equal(channelRole(50,false),'assistant');
 assert.equal(channelRole(0,false),'subscriber');
 assert.equal(canAssignChannelRole('administrator',90,'assistant',50),false);
 assert.equal(canAssignChannelRole('owner',100,'administrator',90),true);
 assert.equal(canAssignChannelRole('owner',100,'administrator',100),false);
 assert.equal(canAssignChannelRole('owner',100,'owner',0),false);
});
