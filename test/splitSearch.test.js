import { describe, it, expect } from 'vitest';
import { esc, highlight, topMatch, completionFor, sharedGroupNames } from '../src/splitSearch.js';

const groups = [{ id: 'g1', name: 'Goa Trip' }, { id: 'g2', name: 'Flatmates' }];
const friends = [{ id: 'f1', name: 'Gopal', phone: '+91 98765 43210' }, { id: 'f2', name: 'Priya Sharma', phone: null }];

describe('esc / highlight', () => {
  it('escapes html', () => expect(esc('<b>&"\'')).toBe('&lt;b&gt;&amp;&quot;&#39;'));
  it('marks the first match, case-insensitively, keeping original casing', () => {
    expect(highlight('Goa Trip', 'goa')).toBe('<mark>Goa</mark> Trip');
    expect(highlight('Priya Sharma', 'sha')).toBe('Priya <mark>Sha</mark>rma');
  });
  it('escapes names and leaves them alone when nothing matches', () => {
    expect(highlight('<i>x</i>', '')).toBe('&lt;i&gt;x&lt;/i&gt;');
    expect(highlight('Bob', 'zz')).toBe('Bob');
  });
});

describe('topMatch', () => {
  it('prefers a group over a friend on a prefix tie', () => {
    expect(topMatch({ q: 'go', groups, friends })).toMatchObject({ kind: 'group', id: 'g1', prefix: true });
  });
  it('falls back to a friend prefix, then to contains', () => {
    expect(topMatch({ q: 'pri', groups, friends })).toMatchObject({ kind: 'friend', id: 'f2', prefix: true });
    expect(topMatch({ q: 'mate', groups, friends })).toMatchObject({ kind: 'group', id: 'g2', prefix: false });
    expect(topMatch({ q: 'sharma', groups, friends })).toMatchObject({ kind: 'friend', id: 'f2', prefix: false });
  });
  it('matches a friend by a 10-digit phone, and returns null for nothing', () => {
    expect(topMatch({ q: '9876543210', groups, friends })).toMatchObject({ kind: 'friend', id: 'f1' });
    expect(topMatch({ q: 'zzz', groups, friends })).toBeNull();
    expect(topMatch({ q: '  ', groups, friends })).toBeNull();
  });
});

describe('completionFor', () => {
  it('returns the untyped tail only for prefix matches', () => {
    expect(completionFor('go', { name: 'Goa Trip', prefix: true })).toBe('a Trip');
    expect(completionFor('mate', { name: 'Flatmates', prefix: false })).toBe('');
    expect(completionFor('go', null)).toBe('');
  });
});

describe('sharedGroupNames', () => {
  it('lists real groups the friend is in, skipping direct containers', () => {
    const gs = [
      { id: 'a', name: 'Goa', members: [{ id: 'f1' }] },
      { id: 'b', name: 'Flat', members: [{ id: 'x' }] },
      { id: 'd', name: '', direct: true, members: [{ id: 'f1' }] },
    ];
    expect(sharedGroupNames('f1', gs)).toEqual(['Goa']);
  });
});
