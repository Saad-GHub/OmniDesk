const test = require('node:test');
const assert = require('node:assert/strict');
const { checkEmailText, checkLinkedInText } = require('../identity');

test('accepts a normal email and lower-cases it', () => {
  assert.deepEqual(checkEmailText(' Ayesha.Khan@Example.com '), { email: 'ayesha.khan@example.com', domain: 'example.com' });
});

test('rejects broken, misspelled and throwaway emails', () => {
  assert.match(checkEmailText('').problem, /required/);
  for (const bad of ['ayesha', 'a@b', 'a@@b.com', 'a b@c.com', '.a@b.com', 'a..b@c.com', 'a@-b.com']) assert.ok(checkEmailText(bad).problem, bad);
  const typo = checkEmailText('ali@gmial.com');
  assert.equal(typo.suggestion, 'ali@gmail.com');
  assert.match(checkEmailText('x@mailinator.com').problem, /throwaway/);
});

test('reads LinkedIn profile links in their usual shapes', () => {
  const want = 'https://www.linkedin.com/in/ayesha-khan-123';
  for (const input of ['https://www.linkedin.com/in/ayesha-khan-123/', 'linkedin.com/in/ayesha-khan-123', 'http://pk.linkedin.com/in/ayesha-khan-123?trk=x', 'www.linkedin.com/in/Ayesha-Khan-123'.replace('Ayesha-Khan', 'ayesha-khan')]) {
    assert.equal(checkLinkedInText(input).url, want, input);
  }
  assert.equal(checkLinkedInText('linkedin.com/in/%C3%A1lvaro-p%C3%A9rez').slug, 'álvaro-pérez');
});

test('rejects links that are not a person on LinkedIn', () => {
  for (const bad of ['', 'https://example.com/in/ayesha', 'https://linkedin.com.evil.com/in/ayesha', 'https://www.linkedin.com/company/devcubix', 'https://www.linkedin.com/jobs/view/1', 'https://www.linkedin.com/in/', 'https://www.linkedin.com/in/a', 'https://www.linkedin.com/in/<script>']) {
    assert.ok(checkLinkedInText(bad).problem, bad);
  }
});
