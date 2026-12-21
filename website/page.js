// Magnetic download buttons and the screenshots that stand up as you scroll.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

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

// ---------------------------------------------------------------- screenshots
const shots = [...document.querySelectorAll('[data-tilt]')];
function tilt() {
  for (const shot of shots) {
    const box = shot.getBoundingClientRect();
    // 1 when the top edge enters the window, 0 once it is a third of the way down from the top.
    const open = Math.min(1, Math.max(0, (box.top - innerHeight * 0.3) / (innerHeight * 0.7)));
    shot.style.setProperty('--open', reduced.matches ? '0' : open.toFixed(3));
  }
}
addEventListener('scroll', tilt, { passive: true });
addEventListener('resize', tilt);
tilt();
