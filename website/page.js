// Magnetic download buttons, the cards inside the loops, and the parts of the page you can try.
import './words.js';
import { clamp, glide, onGlide, reduced } from './glide.js';

/** How close the pointer is to a button, 0 to 1. scene.js squeezes the logo together with it. */
export const field = { pull: 0 };

const REACH = 150; // px around the button in which it is drawn to the pointer
const magnets = [...document.querySelectorAll('[data-magnet]')].map(node => ({
  node, label: node.querySelector('.magnet-label'), x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0
}));
let running = false;

function aim(pointerX, pointerY) {
  field.pull = 0;
  for (const magnet of magnets) {
    const box = magnet.node.getBoundingClientRect();
    // Measure from where the button rests, not from where the pull has moved it.
    const centerX = box.left - magnet.x + box.width / 2;
    const centerY = box.top - magnet.y + box.height / 2;
    const dx = pointerX - centerX;
    const dy = pointerY - centerY;
    const outside = Math.hypot(Math.max(0, Math.abs(dx) - box.width / 2), Math.max(0, Math.abs(dy) - box.height / 2));
    const strength = Math.max(0, 1 - outside / REACH) ** 1.4;
    magnet.tx = dx * 0.42 * strength;
    magnet.ty = dy * 0.55 * strength;
    field.pull = Math.max(field.pull, strength);
  }
  if (!running) { running = true; requestAnimationFrame(step); }
}

let last = 0;
function step(now) {
  const dt = Math.min(0.032, (now - last) / 1000 || 0.016);
  last = now;
  let moving = false;
  for (const magnet of magnets) {
    // A lightly damped spring, so it overshoots a little when let go.
    magnet.vx += ((magnet.tx - magnet.x) * 210 - magnet.vx * 17) * dt;
    magnet.vy += ((magnet.ty - magnet.y) * 210 - magnet.vy * 17) * dt;
    magnet.x += magnet.vx * dt;
    magnet.y += magnet.vy * dt;
    const settled = Math.abs(magnet.vx) + Math.abs(magnet.vy) < 0.4 && Math.hypot(magnet.tx - magnet.x, magnet.ty - magnet.y) < 0.1;
    if (settled) { magnet.x = magnet.tx; magnet.y = magnet.ty; } else moving = true;
    magnet.node.style.setProperty('--mx', `${magnet.x.toFixed(2)}px`);
    magnet.node.style.setProperty('--my', `${magnet.y.toFixed(2)}px`);
    magnet.label.style.setProperty('--lx', `${(magnet.x * 0.28).toFixed(2)}px`);
    magnet.label.style.setProperty('--ly', `${(magnet.y * 0.28).toFixed(2)}px`);
  }
  running = moving;
  if (moving) requestAnimationFrame(step);
}

const release = () => aim(-1e4, -1e4);
addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse' && !reduced.matches) aim(event.clientX, event.clientY);
});
document.documentElement.addEventListener('pointerleave', release);
addEventListener('scroll', () => { if (field.pull) release(); }, { passive: true });

const root = document.documentElement;

// ---------------------------------------------------------------- everything that follows the scroll
const screen = document.getElementById('screen');
const steps = [...document.querySelectorAll('.scene-step .card')].map(card => ({
  card, section: card.closest('.scene-step'), copy: card.closest('.scene-step').querySelector('.copy'), beats: [...card.querySelectorAll('[data-at]')].map(node => ({ node, at: Number(node.dataset.at) }))
}));

function follow() {
  const tall = innerHeight;
  const lag = scrollY - glide.y; // how far the softened position still has to go
  root.classList.toggle('live', !reduced.matches);
  if (reduced.matches) return;
  for (const { card, section, copy, beats } of steps) {
    const { top: realTop, height } = section.getBoundingClientRect();
    const top = realTop + lag;
    const bottom = top + height;
    if (top > tall * 1.3 || bottom < -tall * 0.3) continue;
    // Comes in while the section slides up, stays while it is pinned, leaves as the next one arrives.
    const enter = (clamp((top - tall * 0.12) / (tall * 0.7)) ** 1.3).toFixed(3);
    const leave = clamp((tall * 0.92 - bottom) / (tall * 0.55)).toFixed(3);
    for (const node of [card, copy]) {
      if (!node) continue;
      node.style.setProperty('--in', enter);
      node.style.setProperty('--out', leave);
    }
    const pinned = -top / (height - tall);
    let on = 0;
    for (const { node, at } of beats) {
      const reached = pinned >= at;
      node.classList.toggle('on', reached);
      on += reached;
    }
    card.style.setProperty('--done', (on / beats.length).toFixed(2));
  }
  // 1 when the top edge enters the window, 0 once it is a third of the way down from the top.
  const open = clamp((screen.getBoundingClientRect().top + lag - tall * 0.3) / (tall * 0.7));
  screen.style.setProperty('--open', open.toFixed(3));
}
onGlide(follow);

// Cards and the big screen lean towards the pointer.
const leaning = [screen, ...steps.map(step => step.card)];
// At most once a frame, and only for the cards that are on screen.
let leanAt = null;
addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || reduced.matches) return;
  const first = !leanAt;
  leanAt = event;
  if (first) requestAnimationFrame(() => {
    const px = (leanAt.clientX / innerWidth - 0.5).toFixed(3);
    const py = (leanAt.clientY / innerHeight - 0.5).toFixed(3);
    leanAt = null;
    for (const node of leaning) {
      const box = node.getBoundingClientRect();
      if (box.bottom < 0 || box.top > innerHeight) continue;
      node.style.setProperty('--px', px);
      node.style.setProperty('--py', py);
    }
  });
}, { passive: true });

// ---------------------------------------------------------------- the hiring window
const planButton = document.getElementById('plan-run');
const planNote = document.getElementById('plan-note');
const planSteps = [...document.querySelectorAll('#plan li')];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let planState = 'ready';
planButton.addEventListener('click', async () => {
  if (planState === 'running') return;
  if (planState === 'finished') {
    planSteps.forEach(item => item.classList.remove('done'));
    planNote.textContent = 'Nothing has been changed yet.';
    planButton.textContent = 'Hire and run these steps';
    planState = 'ready';
    return;
  }
  planState = 'running';
  planButton.setAttribute('aria-disabled', 'true');
  planButton.textContent = 'Running';
  for (const [index, item] of planSteps.entries()) {
    planNote.textContent = `Step ${index + 1} of ${planSteps.length}`;
    item.classList.add('busy');
    await wait(reduced.matches ? 150 : 620);
    item.classList.replace('busy', 'done');
  }
  planNote.textContent = `Ayesha is hired. All ${planSteps.length} steps worked.`;
  planButton.removeAttribute('aria-disabled');
  planButton.textContent = 'Start over';
  planState = 'finished';
});

// ---------------------------------------------------------------- screens
const tabs = [...document.querySelectorAll('[role=tab]')];
const screenBody = screen.querySelector('.screen-body');
const screenText = document.getElementById('screen-text');
async function showScreen(tab) {
  if (tab.getAttribute('aria-selected') === 'true') return;
  for (const other of tabs) {
    other.setAttribute('aria-selected', String(other === tab));
    other.tabIndex = other === tab ? 0 : -1;
  }
  screen.setAttribute('aria-labelledby', tab.id);
  screenText.textContent = tab.dataset.text;
  const next = new Image(1600, 900);
  next.src = `img/${tab.dataset.shot}.webp`;
  next.alt = tab.dataset.alt;
  await next.decode().catch(() => {});
  if (tab.getAttribute('aria-selected') !== 'true') return; // another tab was chosen while this one loaded
  if (reduced.matches) { screenBody.replaceChildren(next); return; }
  next.className = 'next';
  screenBody.append(next);
  next.addEventListener('animationend', () => {
    if (!next.isConnected) return;
    next.className = '';
    while (screenBody.firstChild !== next) screenBody.firstChild.remove();
  });
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => showScreen(tab));
  tab.addEventListener('keydown', event => {
    const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const next = tabs[(index + move + tabs.length) % tabs.length];
    next.focus();
    showScreen(next);
  });
});

// ---------------------------------------------------------------- two-step code, a new one every 12 seconds
const demo = document.querySelector('.code-demo');
const digits = [...demo.querySelectorAll('.digits span')];
let spent = 25;
let demoTimer = 0;
function tickCode() {
  spent += 100 / 120;
  if (spent >= 100) {
    spent = 0;
    digits.forEach((digit, index) => {
      digit.textContent = Math.floor(Math.random() * 10);
      digit.classList.remove('flip');
      void digit.offsetWidth; // restart the animation
      digit.style.setProperty('--i', index);
      digit.classList.add('flip');
    });
  }
  demo.style.setProperty('--spent', spent.toFixed(1));
}
new IntersectionObserver(([entry]) => {
  clearInterval(demoTimer);
  if (entry.isIntersecting && !reduced.matches) demoTimer = setInterval(tickCode, 100);
}).observe(demo);

// ---------------------------------------------------------------- menu on small windows
const menu = document.querySelector('.menu');
if (menu) {
  menu.addEventListener('click', event => { if (event.target.closest('a')) menu.open = false; });
  document.addEventListener('click', event => { if (menu.open && !menu.contains(event.target)) menu.open = false; });
  addEventListener('keydown', event => { if (event.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); } });
}

// The other screens load and decode while nothing else is going on, so a tab shows at once.
const warm = () => tabs.forEach(tab => {
  const img = new Image();
  img.decoding = 'async';
  img.src = `img/${tab.dataset.shot}.webp`;
  img.decode().catch(() => {});
});
if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 4000 }); else setTimeout(warm, 2500);
