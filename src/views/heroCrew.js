// "Everyone in the group" panel on the group card. The card's avatar stack shows five coins + a
// "+N"; tapping it grows a frosted panel out of that exact spot (a circular reveal) with every
// member popping in one after another, and tapping × / outside / Back shrinks it back into the stack.
// groups.js feeds it the markup via setCrew(); it only deals with showing / hiding.
// To remove: delete this file, the #heroCrew block in index.html, the .hero-crew CSS, setCrew/closeCrew
// calls in views/groups.js and `.hero-crew` in backnav.js.

import { $ } from '../dom.js';

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
let anim = null;
let isOpen = false;

// The reveal's origin (centre of the avatar stack, in the card's own coordinates) and how far the
// circle must grow to cover the whole card.
function geometry() {
  const hero = $('groupHero').getBoundingClientRect();
  const st = $('groupHeroAvatars').getBoundingClientRect();
  const x = st.left - hero.left + st.width / 2;
  const y = st.top - hero.top + st.height / 2;
  const r = Math.hypot(Math.max(x, hero.width - x), Math.max(y, hero.height - y)) + 8;
  return { x, y, r, small: Math.max(st.height, 26) / 2 };
}

export function setCrew(title, html) {
  $('heroCrewTitle').textContent = title;
  const grid = $('heroCrewGrid');
  if (grid.dataset.h !== html) {
    grid.dataset.h = html;
    grid.innerHTML = html;
  }
}

export function openCrew() {
  const el = $('heroCrew');
  if (isOpen || !$('groupHeroAvatars').children.length) return;
  isOpen = true;
  anim?.cancel();
  const { x, y, r, small } = geometry();
  el.classList.add('open');
  el.setAttribute('aria-hidden', 'false');
  $('groupHeroAvatars').setAttribute('aria-expanded', 'true');
  $('heroCrewGrid').scrollTop = 0;
  if (reduced()) return;
  anim = el.animate(
    [{ clipPath: `circle(${small}px at ${x}px ${y}px)` }, { clipPath: `circle(${r}px at ${x}px ${y}px)` }],
    { duration: 480, easing: 'cubic-bezier(.2,.8,.2,1)' },
  );
}

export function closeCrew(instant = false) {
  const el = $('heroCrew');
  if (!isOpen) return;
  isOpen = false;
  anim?.cancel();
  anim = null;
  $('groupHeroAvatars').setAttribute('aria-expanded', 'false');
  el.setAttribute('aria-hidden', 'true');
  if (instant || reduced()) {
    el.classList.remove('open', 'closing');
    return;
  }
  const { x, y, r, small } = geometry();
  el.classList.add('closing'); // keeps it visible while it shrinks; members drop out immediately
  el.classList.remove('open');
  const a = el.animate(
    [{ clipPath: `circle(${r}px at ${x}px ${y}px)` }, { clipPath: `circle(${small}px at ${x}px ${y}px)` }],
    { duration: 360, easing: 'cubic-bezier(.5,0,.75,.2)' },
  );
  anim = a;
  a.onfinish = () => {
    if (anim === a) anim = null;
    if (!isOpen) el.classList.remove('closing');
  };
}

export function initHeroCrew() {
  const stack = $('groupHeroAvatars');
  stack.addEventListener('click', openCrew);
  stack.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openCrew();
    }
  });
  $('heroCrewClose').addEventListener('click', () => closeCrew());
  // Tapping the empty part of the panel closes it too.
  $('heroCrew').addEventListener('click', (e) => {
    if (!e.target.closest('.crew-m, .hero-crew-x')) closeCrew();
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && isOpen && closeCrew());
}
