import { describe, it, expect } from 'vitest';
import { summarizeSplit, splitParts, friendLabel } from '../src/splitSummary.js';

describe('friendLabel', () => {
  it('uses first names and collapses past two', () => {
    expect(friendLabel(['Priya Sharma'])).toBe('Priya');
    expect(friendLabel(['Priya Sharma', 'Bob'])).toBe('Priya & Bob');
    expect(friendLabel(['A', 'B', 'C', 'D'])).toBe('A, B +2');
    expect(friendLabel([])).toBe('');
  });
});

describe('summarizeSplit', () => {
  it('nothing chosen', () => {
    expect(summarizeSplit({})).toBe('Split with friends · optional');
  });
  it('a group', () => {
    expect(summarizeSplit({ groupName: 'Goa Trip', count: 4, total: 4 })).toBe('Goa Trip · 4 people · Equally');
  });
  it('friends with a mode', () => {
    expect(summarizeSplit({ friendNames: ['Priya Sharma', 'Bob'], count: 3, total: 3, mode: 'amount' })).toBe('Priya & Bob · 3 people · By amount');
  });
  it('people left out in equal mode', () => {
    expect(summarizeSplit({ groupName: 'Flat', count: 3, total: 4 })).toBe('Flat · 3 of 4 people · Equally');
  });
  it('percent and shares labels', () => {
    expect(summarizeSplit({ groupName: 'G', count: 2, total: 2, mode: 'percent' })).toMatch(/By %$/);
    expect(summarizeSplit({ groupName: 'G', count: 2, total: 2, mode: 'shares' })).toMatch(/By shares$/);
  });
});

describe('splitParts', () => {
  it('separates the bold title from the soft meta pill', () => {
    expect(splitParts({})).toEqual({ title: 'Split with friends', meta: 'optional' });
    expect(splitParts({ groupName: 'Goa Trip', count: 4, total: 4 })).toEqual({ title: 'Goa Trip', meta: '4 people · Equally' });
  });
});

describe('splitParts — someone else paid', () => {
  it('names the payer in the meta pill', () => {
    expect(splitParts({ groupName: 'Goa Trip', count: 4, total: 4, payerName: 'Bikram' })).toEqual({ title: 'Goa Trip', meta: '4 people · Equally · Bikram paid' });
  });
  it('says nothing about the payer when it is you', () => {
    expect(splitParts({ groupName: 'Goa Trip', count: 4, total: 4, payerName: null }).meta).toBe('4 people · Equally');
  });
});
