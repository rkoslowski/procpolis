import { expect, it } from 'vitest';

import { FactStore } from './facts';
import { PeopleView, peopleLenses } from './people-lens';
import { ProcessStore } from './processes';
import {
  domainOf,
  groupName,
  idInside,
  isConfined,
  USER_KINDS,
  userKind,
  userName,
} from './rights';
import { facts, process, rights, rootRights } from './testing';

it('finds the names of users and groups, and follows changes', () => {
  const store = new FactStore();
  expect(userName(store, 0)).toBeNull();
  store.apply([
    facts('users', { root: { id: 0, group: 5 }, toor: { id: 0 }, constructor: { id: 7 } }),
    facts('groups', { wheel: { id: 10 } }),
  ]);
  expect([0, 5, 7].map((id) => userName(store, id))).toEqual(['root', null, 'constructor']);
  expect(groupName(store, 10)).toBe('wheel');
  store.apply([facts('users', { anna: { id: 5 } })]);
  expect([0, 5].map((id) => userName(store, id))).toEqual([null, 'anna']);
});

it('translates users into those of a container', () => {
  const map = [0, 1000, 1, 1, 524288, 65536];
  expect([1000, 524288, 589823, 589824, 0].map((id) => idInside(map, id))).toEqual([
    0,
    1,
    65536,
    null,
    null,
  ]);
  expect(idInside([], 5)).toBeNull();
  expect(idInside([1, 2], 2)).toBeNull(); // cut off
});

it('sorts users by where they come from', () => {
  const kinds = [0, 70, 999, 1000, 59999, 61184, 65534, 524288].map(
    (id) => USER_KINDS[userKind(id)],
  );
  expect(kinds).toEqual([
    'Root',
    'Services',
    'Services',
    'People',
    'People',
    'Made up for one service',
    'Services',
    'Only inside containers',
  ]);
});

it('reads the domain out of an SELinux context', () => {
  expect(domainOf(rights({ label: 'a:b:c_t:s0:c1,c2' }))).toBe('c_t');
  expect(domainOf(rights({ label: 'docker-default (enforce)' }))).toBeNull();
  const isIt = (domain: string) => isConfined(rights({ label: `a:b:${domain}:s0` }));
  expect(['avahi_t', 'unconfined_t', 'spc_t', 'container_t'].map(isIt)).toEqual([
    true,
    false,
    false,
    true,
  ]);
  expect(isConfined(rights({ label: '' }))).toBe(false);
});

it('counts the answers of everyone', () => {
  const processes = new ProcessStore();
  processes.apply(
    [process(1, { rights: rootRights() }), process(2, { rights: rights() }), process(3)],
    null,
    null,
  );
  const lens = peopleLenses(new FactStore(), processes).find(({ label }) => label === 'User');
  expect(lens).toBeDefined();
  if (lens !== undefined) {
    const view = new PeopleView(lens, processes);
    expect(view.counts).toEqual([2, 1, 0, 0, 0]);
    expect(view.members(0)).toEqual([1, 3]);
    expect(view.category(2)).toBe(1);
    expect(view.category(9)).toBeNull();
  }
});
