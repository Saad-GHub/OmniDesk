// Interface motion: small, purposeful animations layered on top of the existing UI.
// Like toast.js it mostly watches the DOM, so renderer.js and the views need few changes.
//
//   - Theme wipe        the new theme spreads out from the toggle button
//   - Number odometer   .stat-value digits roll into place
//   - Hold to confirm   disconnect / sign out / clear must be held, release early to cancel
//   - Button progress   sync buttons turn into their own progress bar while busy
//   - Drag lift         Kanban cards lift on grab; the column opens a gap where they will land
//   - Skeleton handoff  a list that was showing a skeleton reveals its content with a sweep
//   - Collapse out      removed rows fold away before the list closes the gap
//
// Everything respects "Reduce motion" (system setting, or Profile → Notifications).
(function () {
  const root = document.documentElement;
  const MOTION_KEY = 'omnidesk-motion';
  const systemReduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  function readPref() {
    try { return localStorage.getItem(MOTION_KEY) || 'system'; } catch { return 'system'; }
  }
  function applyMotionPref() {
    const pref = readPref();
    const reduce = pref === 'reduced' || (pref === 'system' && systemReduce.matches);
    root.dataset.motion = reduce ? 'reduced' : 'full';
  }
  applyMotionPref();
  systemReduce.addEventListener?.('change', applyMotionPref);
  const reduced = () => root.dataset.motion === 'reduced';

  // ------------------------------------------------------------ theme wipe
  /** Run `apply` (which switches the theme) as a circular wipe from `originEl`. */
  function themeWipe(originEl, apply) {
    if (reduced() || typeof document.startViewTransition !== 'function' || !originEl) {
      apply();
      return;
    }
    const rect = originEl.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const transition = document.startViewTransition(apply);
    transition.ready.then(() => {
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 560, easing: 'cubic-bezier(.2, .8, .2, 1)', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(() => {});
  }

  // ------------------------------------------------------------ odometer
  const odoObserver = new MutationObserver(records => {
    const targets = new Set(records.map(r => (r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest('.stat-value')).filter(Boolean));
    targets.forEach(renderOdometer);
  });
  const ODO_OPTIONS = { childList: true, characterData: true, subtree: true };

  function renderOdometer(el) {
    const next = el.textContent;
    const prev = el.dataset.odoText;
    if (next === prev) return;
    el.dataset.odoText = next;
    if (reduced() || !/\d/.test(next)) return;

    // Line up digits from the right so "9" → "10" rolls the ones column.
    const prevDigits = String(prev || '').replace(/\D/g, '');
    const nextDigitCount = next.replace(/\D/g, '').length;
    let digitIndex = 0;
    const visual = document.createElement('span');
    visual.className = 'odo';
    visual.setAttribute('aria-hidden', 'true');
    const columns = [];
    for (const ch of next) {
      if (!/\d/.test(ch)) {
        visual.append(ch === ' ' ? '\u00a0' : ch); // a plain space is dropped at the edge of a flex item
        continue;
      }
      const fromRight = nextDigitCount - digitIndex - 1;
      const prevChar = prevDigits[prevDigits.length - 1 - fromRight];
      const from = prevChar === undefined ? 0 : Number(prevChar);
      const col = document.createElement('span');
      col.className = 'odo-col';
      const strip = document.createElement('span');
      strip.className = 'odo-strip';
      for (let d = 0; d <= 9; d++) {
        const digit = document.createElement('span');
        digit.textContent = String(d);
        strip.append(digit);
      }
      strip.style.setProperty('--d', String(from));
      strip.style.transitionDelay = `${Math.min(digitIndex, 6) * 45}ms`;
      col.append(strip);
      visual.append(col);
      columns.push([strip, Number(ch)]);
      digitIndex++;
    }
    const label = document.createElement('span');
    label.className = 'sr-only';
    label.textContent = next;

    odoObserver.disconnect();
    el.replaceChildren(label, visual);
    odoObserver.takeRecords();
    observeOdometers();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      columns.forEach(([strip, digit]) => strip.style.setProperty('--d', String(digit)));
    }));
  }

  function observeOdometers() {
    document.querySelectorAll('.stat-value').forEach(el => odoObserver.observe(el, ODO_OPTIONS));
  }

  // ------------------------------------------------------------ hold to confirm
  const HOLD_SELECTOR = '.account-connect.account-disconnect, #btn-logout, #btn-clear-notifs, [data-hold-confirm]';
  const HOLD_MS = 900;
  let hold = null; // { btn, timer }

  const holdButton = target => {
    const btn = target?.closest?.('button');
    return btn && btn.matches(HOLD_SELECTOR) && !btn.disabled ? btn : null;
  };

  function startHold(btn) {
    cancelHold();
    btn.classList.remove('hold-hint');
    btn.classList.add('holding');
    hold = {
      btn,
      timer: setTimeout(async () => {
        btn.classList.remove('holding');
        btn.classList.add('hold-done');
        setTimeout(() => btn.classList.remove('hold-done'), 500);
        hold = null;
        const collapseTargets = btn.dataset.collapse ? document.querySelectorAll(btn.dataset.collapse) : [];
        if (collapseTargets.length) await collapseOut([...collapseTargets].flatMap(list => [...list.children]));
        btn._holdPass = true;
        try { btn.click(); } finally { btn._holdPass = false; }
        // The pointer/key release that follows would click again: swallow it quietly.
        btn._quietUntil = Date.now() + 1500;
      }, HOLD_MS)
    };
  }

  function cancelHold() {
    if (!hold) return;
    clearTimeout(hold.timer);
    hold.btn.classList.remove('holding');
    hold = null;
  }

  function bindHoldToConfirm() {
    document.addEventListener('click', e => {
      const btn = e.target?.closest?.('button');
      if (!btn || !btn.matches(HOLD_SELECTOR) || btn._holdPass) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (Date.now() < (btn._quietUntil || 0)) return;
      if (!btn.disabled && !hold) {
        btn.classList.remove('hold-hint');
        void btn.offsetWidth; // restart the hint animation
        btn.classList.add('hold-hint');
        setTimeout(() => btn.classList.remove('hold-hint'), 1400);
      }
    }, true);
    document.addEventListener('pointerdown', e => {
      const btn = e.button === 0 ? holdButton(e.target) : null;
      if (btn) startHold(btn);
    }, true);
    ['pointerup', 'pointercancel'].forEach(type => document.addEventListener(type, cancelHold, true));
    document.addEventListener('pointerout', e => {
      if (hold && e.target === hold.btn && !hold.btn.contains(e.relatedTarget)) cancelHold();
    }, true);
    document.addEventListener('keydown', e => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        const btn = holdButton(e.target);
        if (btn) { e.preventDefault(); startHold(btn); }
      }
    }, true);
    document.addEventListener('keyup', e => {
      if ((e.key === ' ' || e.key === 'Enter') && hold) cancelHold();
    }, true);
    // Tell people (and screen readers) how these buttons work.
    document.addEventListener('pointerover', e => {
      const btn = holdButton(e.target);
      if (btn && !btn.title) btn.title = 'Press and hold to confirm';
    }, true);
    document.addEventListener('focusin', e => {
      const btn = holdButton(e.target);
      if (btn) btn.setAttribute('aria-description', 'Press and hold to confirm');
    }, true);
  }

  // ------------------------------------------------------------ button → progress
  const PROGRESS_SELECTOR = '#btn-sync-clickup, #btn-sync-slack, #btn-sync-gmail, #btn-sync-all, #btn-li-sync-feed, #btn-gm-refresh, [data-progress-button]';
  const isBusy = btn => btn.disabled || btn.classList.contains('is-loading') || btn.classList.contains('spinning');

  function updateProgress(btn) {
    const busy = isBusy(btn);
    if (busy && !btn.classList.contains('as-progress')) {
      clearTimeout(btn._progressTimer);
      btn.classList.remove('progress-done');
      btn.classList.add('as-progress');
    } else if (!busy && btn.classList.contains('as-progress') && !btn.classList.contains('progress-done')) {
      btn.classList.add('progress-done');
      btn._progressTimer = setTimeout(() => btn.classList.remove('as-progress', 'progress-done'), 520);
    }
  }

  const progressObserver = new MutationObserver(records => {
    new Set(records.map(r => r.target)).forEach(target => {
      if (target.matches?.(PROGRESS_SELECTOR)) updateProgress(target);
    });
  });

  // ------------------------------------------------------------ drag lift + parting list
  function clearParting() {
    document.querySelectorAll('.part-before').forEach(el => el.classList.remove('part-before'));
    document.querySelectorAll('.part-end').forEach(el => el.classList.remove('part-end'));
  }

  function bindDragLift() {
    document.addEventListener('pointerdown', e => {
      const card = e.button === 0 ? e.target.closest?.('.kanban-card[draggable="true"]') : null;
      if (card) card.classList.add('lifted');
    }, true);
    const drop = () => {
      document.querySelectorAll('.kanban-card.lifted').forEach(el => el.classList.remove('lifted'));
      clearParting();
    };
    ['pointerup', 'dragend', 'drop'].forEach(type => document.addEventListener(type, drop, true));
    document.addEventListener('dragover', e => {
      const body = e.target.closest?.('.kanban-col')?.querySelector('.kanban-col-body');
      if (!body || reduced()) { clearParting(); return; }
      const cards = [...body.querySelectorAll('.kanban-card:not(.dragging)')];
      const before = cards.find(card => {
        const r = card.getBoundingClientRect();
        return e.clientY < r.top + r.height / 2;
      });
      document.querySelectorAll('.part-before').forEach(el => { if (el !== before) el.classList.remove('part-before'); });
      document.querySelectorAll('.part-end').forEach(el => { if (el !== body || before) el.classList.remove('part-end'); });
      if (before) before.classList.add('part-before');
      else body.classList.add('part-end');
    });
    document.addEventListener('dragleave', e => {
      if (!e.relatedTarget || !e.relatedTarget.closest?.('.kanban')) clearParting();
    });
  }

  // ------------------------------------------------------------ skeleton → content
  const revealObserver = new MutationObserver(records => {
    for (const record of records) {
      const hadSkeleton = [...record.removedNodes].some(n => n.nodeType === 1 && n.classList.contains('skeleton-list'));
      const target = record.target;
      if (!hadSkeleton || target.querySelector(':scope > .skeleton-list') || reduced()) continue;
      target.classList.remove('reveal-in');
      void target.offsetWidth;
      target.classList.add('reveal-in');
      setTimeout(() => target.classList.remove('reveal-in'), 900);
    }
  });

  // ------------------------------------------------------------ collapse out
  /** Fold elements away (height → 0). Resolves when done; the caller then removes them. */
  function collapseOut(elements) {
    const list = [].concat(elements || []).filter(el => el && el.isConnected);
    if (!list.length || reduced()) return Promise.resolve();
    return Promise.all(list.slice(0, 20).map((el, i) => {
      const style = getComputedStyle(el);
      const height = el.getBoundingClientRect().height;
      el.style.overflow = 'hidden';
      return el.animate([
        { height: `${height}px`, opacity: 1, transform: 'none', marginTop: style.marginTop, marginBottom: style.marginBottom, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom },
        { height: `${height}px`, opacity: 0, transform: 'translateX(14px)', offset: 0.45 },
        { height: '0px', opacity: 0, transform: 'translateX(14px)', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' }
      ], { duration: 320, delay: i * 35, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'forwards' }).finished.catch(() => {});
    }));
  }

  // ------------------------------------------------------------ setup
  function bindMotionSetting() {
    const toggle = document.getElementById('pref-reduce-motion');
    if (!toggle) return;
    toggle.checked = reduced();
    toggle.addEventListener('change', () => {
      try { localStorage.setItem(MOTION_KEY, toggle.checked ? 'reduced' : 'full'); } catch {}
      applyMotionPref();
      window.omniToast?.(toggle.checked ? 'Animations reduced.' : 'Animations turned on.', 'success');
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindHoldToConfirm();
    bindDragLift();
    bindMotionSetting();
    document.querySelectorAll('.stat-value').forEach(el => { el.dataset.odoText = el.textContent; });
    observeOdometers();
    progressObserver.observe(document.body, { attributes: true, attributeFilter: ['disabled', 'class'], subtree: true });
    revealObserver.observe(document.body, { childList: true, subtree: true });
  });

  window.omniMotion = { themeWipe, collapseOut, reduced };
})();
