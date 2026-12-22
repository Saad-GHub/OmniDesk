// A scroll position that follows the real one softly. Everything animated by scrolling reads
// `glide.y`, so a mouse wheel's jumps turn into one continuous movement.
export const reduced = matchMedia('(prefers-reduced-motion: reduce)');
export const clamp = value => Math.min(1, Math.max(0, value));
export const glide = { y: scrollY };

const listeners = [];
const bar = document.getElementById('top');
let running = false;
let last = 0;

function tell() {
  bar.style.setProperty('--read', clamp(glide.y / (document.documentElement.scrollHeight - innerHeight)).toFixed(4));
  for (const listener of listeners) listener();
}

function step(now) {
  const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
  last = now;
  // After a jump to another part of the page, skip most of the way instead of racing through it.
  const furthest = innerHeight * 1.2;
  const gap = Math.max(-furthest, Math.min(furthest, scrollY - glide.y));
  glide.y = scrollY - gap * Math.exp(-8 * dt); // a little softer, so wheel steps blend into one glide
  running = Math.abs(scrollY - glide.y) > 0.3;
  if (!running) glide.y = scrollY;
  tell();
  if (running) requestAnimationFrame(step);
}

function wake() {
  if (reduced.matches) {
    glide.y = scrollY;
    tell();
  } else if (!running) {
    running = true;
    last = performance.now();
    requestAnimationFrame(step);
  }
}

/** Calls `listener` now and whenever the softened position or the size of the window changes. */
export function onGlide(listener) {
  listeners.push(listener);
  listener();
}

addEventListener('scroll', wake, { passive: true });
addEventListener('resize', tell);
reduced.addEventListener('change', wake);
tell();
