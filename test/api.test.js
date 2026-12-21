const test = require('node:test');
const assert = require('node:assert/strict');
const { apiJson, collectPages, mapLimit } = require('../main/api');

const reply = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
function withFetch(replies, work) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => replies[Math.min(calls++, replies.length - 1)]();
  return work(() => calls).finally(() => { globalThis.fetch = original; });
}

test('retries when the provider rate-limits', () => withFetch([
  () => reply(429, {}, { 'retry-after': '0.01' }), () => reply(200, { ok: true, n: 1 })
], async calls => {
  assert.equal((await apiJson('https://x', 't')).n, 1);
  assert.equal(calls(), 2);
}));

test('provider errors keep their message and status, even without JSON', async () => {
  await withFetch([() => reply(200, { ok: false, error: 'missing_scope', needed: 'channels:read' })], () =>
    assert.rejects(apiJson('https://x', 't'), error => error.message === 'missing_scope' && error.needed === 'channels:read'));
  await withFetch([() => reply(502, '<html>Bad gateway</html>')], () =>
    assert.rejects(apiJson('https://x', 't'), error => error.status === 502 && /502/.test(error.message)));
});

test('an empty reply is not an error', () => withFetch([() => reply(200, '')], async () => assert.deepEqual(await apiJson('https://x', 't'), {})));

test('collects every page and says when it stopped early', async () => {
  const pages = { undefined: { items: [1, 2], next: 'b' }, b: { items: [3, 4], next: 'c' }, c: { items: [5] } };
  assert.deepEqual(await collectPages(async cursor => pages[cursor], 100), { items: [1, 2, 3, 4, 5], truncated: false });
  assert.deepEqual(await collectPages(async cursor => pages[cursor], 3), { items: [1, 2, 3], truncated: true });
  assert.deepEqual(await collectPages(async cursor => pages[cursor], 5), { items: [1, 2, 3, 4, 5], truncated: false });
});

test('mapLimit keeps order and respects the limit', async () => {
  let running = 0;
  let peak = 0;
  const out = await mapLimit([5, 1, 3, 2, 4], 2, async n => {
    peak = Math.max(peak, ++running);
    await new Promise(resolve => setTimeout(resolve, n));
    running--;
    return n * 10;
  });
  assert.deepEqual(out, [50, 10, 30, 20, 40]);
  assert.equal(peak, 2);
});

test('a dropped connection is tried again for reads, never for sends', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (calls === 1) throw new TypeError('fetch failed');
    return new Response('{"ok":true}');
  });
  assert.deepEqual(await apiJson('https://api.example.com/list', 'token'), { ok: true });
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(apiJson('https://api.example.com/send', 'token', { method: 'POST' }), /Could not reach api\.example\.com/);
  assert.equal(calls, 1);
});
