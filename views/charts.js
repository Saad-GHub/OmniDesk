omniDefine('charts', function (module, require) {
// Home page charts: hires per month and tasks created / completed per week.
const { h } = require('./shared');

const NS = 'http://www.w3.org/2000/svg';
const DAY = 24 * 60 * 60 * 1000;
const HEIGHT = 190;
const PLOT = { top: 14, right: 4, bottom: 24, left: 28 };

function s(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

/** Whole-number axis with 2-4 even steps: 1, 2, 5, 10, 20, 50… */
function axisTicks(max) {
  const rough = Math.max(1, max) / 3;
  const base = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map(m => m * base).find(n => n >= rough));
  const ticks = [0];
  while (ticks[ticks.length - 1] < Math.max(1, max)) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

/** Column with a rounded top and a square foot on the baseline. */
function column(x, y, width, height) {
  const r = Math.min(4, width / 2, height);
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

function tooltipFor(box) {
  const tip = h('div', { class: 'chart-tip', hidden: true });
  box.append(tip);
  return {
    show(x, title, rows) {
      tip.replaceChildren(h('small', { text: title }), ...rows.map(row => h('div', { class: 'chart-tip-row' }, h('i', { class: `series-${row.slot}` }), h('strong', { text: String(row.value) }), h('span', { text: row.name }))));
      tip.hidden = false;
      tip.style.left = `${Math.max(0, Math.min(x - tip.offsetWidth / 2, box.clientWidth - tip.offsetWidth))}px`;
    },
    hide() { tip.hidden = true; }
  };
}

/**
 * Column chart. `labels` are the x categories, `series` is [{ name, slot, values }].
 * Values are also in the table below the chart, so nothing depends on hovering.
 */
function columnChart(container, { labels, longLabels = labels, series, emptyText }) {
  const totals = series.flatMap(item => item.values);
  if (!totals.some(Boolean)) {
    container.replaceChildren(h('p', { class: 'inbox-empty', text: emptyText }));
    return;
  }
  const width = Math.max(260, container.clientWidth || 420);
  const innerWidth = width - PLOT.left - PLOT.right;
  const innerHeight = HEIGHT - PLOT.top - PLOT.bottom;
  const ticks = axisTicks(Math.max(...totals));
  const top = ticks[ticks.length - 1];
  const yOf = value => PLOT.top + innerHeight - (value / top) * innerHeight;
  const band = innerWidth / labels.length;
  const barWidth = Math.min(24, (band * 0.7 - 2 * (series.length - 1)) / series.length);
  const groupWidth = barWidth * series.length + 2 * (series.length - 1);

  const plot = h('div', { class: 'chart-plot' });
  const tip = tooltipFor(plot);
  const svg = s('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, width, height: HEIGHT, role: 'group' });
  for (const tick of ticks) {
    svg.append(
      s('line', { x1: PLOT.left, x2: width - PLOT.right, y1: yOf(tick), y2: yOf(tick), class: tick ? 'chart-grid' : 'chart-axis' }),
      s('text', { x: PLOT.left - 8, y: yOf(tick) + 4, 'text-anchor': 'end', class: 'chart-label' }, String(tick)));
  }
  labels.forEach((label, index) => {
    const left = PLOT.left + band * index;
    const start = left + (band - groupWidth) / 2;
    const rows = series.map(item => ({ name: item.name, slot: item.slot, value: item.values[index] }));
    const group = s('g', { class: 'chart-group', tabindex: '0', role: 'img', 'aria-label': `${longLabels[index]}: ${rows.map(row => `${row.value} ${row.name.toLowerCase()}`).join(', ')}` });
    rows.forEach((row, i) => {
      if (row.value) group.append(s('path', { class: `series-${row.slot}`, d: column(start + i * (barWidth + 2), yOf(row.value), barWidth, yOf(0) - yOf(row.value)) }));
    });
    group.append(s('rect', { x: left, y: PLOT.top, width: band, height: innerHeight, fill: 'transparent' }));
    const show = () => tip.show(left + band / 2, longLabels[index], rows);
    group.addEventListener('pointerenter', show);
    group.addEventListener('focus', show);
    group.addEventListener('pointerleave', tip.hide);
    group.addEventListener('blur', tip.hide);
    svg.append(group, s('text', { x: left + band / 2, y: HEIGHT - 6, 'text-anchor': 'middle', class: 'chart-label' }, label));
  });
  plot.prepend(svg);

  const wasOpen = container.querySelector('details')?.open;
  container.replaceChildren(
    ...(series.length > 1 ? [h('div', { class: 'chart-key' }, series.map(item => h('span', {}, h('i', { class: `series-${item.slot}` }), item.name)))] : []),
    plot,
    h('details', { class: 'chart-table', open: wasOpen || undefined }, h('summary', { text: 'Show as table' }),
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: '' }), series.map(item => h('th', { text: item.name })))),
        h('tbody', {}, labels.map((_label, i) => h('tr', {}, h('th', { text: longLabels[i] }), series.map(item => h('td', { text: String(item.values[i]) }))))))));
}

// ---------------------------------------------------------------- data
const countIn = (dates, from, to) => dates.filter(date => date >= from && date < to).length;
const asTimes = values => values.map(value => new Date(value || NaN).getTime()).filter(time => !Number.isNaN(time));

function hiresPerMonth(workers, now = new Date()) {
  const months = Array.from({ length: 6 }, (_unused, i) => new Date(now.getFullYear(), now.getMonth() - 5 + i, 1));
  const dates = asTimes(workers.map(w => w.hiredAt));
  return {
    labels: months.map(m => m.toLocaleDateString([], { month: 'short' })),
    longLabels: months.map(m => m.toLocaleDateString([], { month: 'long', year: 'numeric' })),
    values: months.map(m => countIn(dates, m.getTime(), new Date(m.getFullYear(), m.getMonth() + 1, 1).getTime()))
  };
}

function tasksPerWeek(tasks, now = new Date()) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const weeks = Array.from({ length: 8 }, (_unused, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - (7 - i) * 7));
  const next = week => new Date(week.getFullYear(), week.getMonth(), week.getDate() + 7).getTime();
  const created = asTimes(tasks.map(t => t.createdAt));
  const completed = asTimes(tasks.map(t => t.completedAt));
  const short = date => date.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return {
    labels: weeks.map(short),
    longLabels: weeks.map(week => `${short(week)} – ${short(new Date(next(week) - DAY / 2))}`),
    created: weeks.map(week => countIn(created, week.getTime(), next(week))),
    completed: weeks.map(week => countIn(completed, week.getTime(), next(week)))
  };
}

let drawn = '';
function render(force = false) {
  const hiresBox = document.getElementById('chart-hires');
  const tasksBox = document.getElementById('chart-tasks');
  if (!hiresBox.clientWidth) return; // Home is not visible; drawn when it is opened
  const { hiredWorkers, clickupTasks } = window.omni.workspace;
  const hires = hiresPerMonth(hiredWorkers);
  const tasks = tasksPerWeek(clickupTasks);
  // Redraw only when something changed, so an open tooltip or table is left alone.
  const state = JSON.stringify([hires, tasks, hiresBox.clientWidth]);
  if (state === drawn && force !== true) return;
  drawn = state;
  columnChart(hiresBox, { ...hires, series: [{ name: 'Hires', slot: 1, values: hires.values }], emptyText: 'No hires in the last 6 months.' });
  columnChart(tasksBox, {
    ...tasks,
    series: [{ name: 'Created', slot: 1, values: tasks.created }, { name: 'Completed', slot: 2, values: tasks.completed }],
    emptyText: 'No tasks created or completed in the last 8 weeks. Sync ClickUp to fill this chart.'
  });
}

function bind() {
  document.addEventListener('omni:tab', event => { if (event.detail === 'home') render(); });
  let timer = null;
  window.addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(render, 150); });
}

module.exports = { bind, render: () => render(), axisTicks, hiresPerMonth, tasksPerWeek };
});
