import { describe, it, expect } from 'vitest';
import { skelHomeList, skelExpenseList, skelGroupTiles, skelChat } from '../src/skeleton.js';

const count = (html, re) => (html.match(re) || []).length;

describe('skeleton builders', () => {
  it('are hidden from assistive tech and contain no text content', () => {
    for (const html of [skelHomeList(), skelExpenseList(), skelGroupTiles(), skelChat()]) {
      expect(html).toContain('aria-hidden="true"');
      expect(html.replace(/<[^>]*>/g, '').trim()).toBe(''); // only boxes, no copy
    }
  });
  it('home list has two day groups and five rows', () => {
    const h = skelHomeList();
    expect(count(h, /class="skel-day"/g)).toBe(2);
    expect(count(h, /skel-card skel-txn/g)).toBe(5);
  });
  it('group expense list has one day group and three rows', () => {
    const h = skelExpenseList();
    expect(count(h, /class="skel-day"/g)).toBe(1);
    expect(count(h, /skel-card skel-txn/g)).toBe(3);
  });
  it('group tiles honour the requested count', () => {
    expect(count(skelGroupTiles(4), /class="skel-tile"/g)).toBe(4);
    expect(count(skelGroupTiles(), /class="skel-tile"/g)).toBe(3);
  });
  it('chat alternates sides and has both', () => {
    const h = skelChat();
    expect(h).toContain('skel-bub theirs');
    expect(h).toContain('skel-bub mine');
  });
});
