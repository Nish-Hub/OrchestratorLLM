import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orchestrate } from '../src/orchestrator.js';
import { runCascade } from '../src/cascade.js';
import { nonEmpty } from '../src/verify.js';

const providers = [
  { id: 'local', tier: 'cheap', location: 'local', model: 'qwen', costPer1k: 0 },
  { id: 'gemini', tier: 'mid', location: 'hosted', model: 'gemini-flash', costPer1k: 0.3 },
  { id: 'groq', tier: 'strong', location: 'hosted', model: 'llama-70b', costPer1k: 0.6 }
];

// A fake callModel whose answer quality is scripted per provider id.
const fakeCaller = replies => async (provider) => ({ content: replies[provider.id] ?? '', tokensIn: 100, tokensOut: 50 });

test('cheap model that passes verification is used with no escalation', async () => {
  const out = await runCascade({
    candidates: [providers[0], providers[1]],
    payload: { messages: [] },
    callModel: fakeCaller({ local: 'good answer' }),
    verify: nonEmpty
  });
  assert.equal(out.routing.chosen, 'local');
  assert.equal(out.routing.escalations, 0);
  assert.equal(out.routing.estCost, 0); // local is free
});

test('failure on the cheap model escalates exactly one tier', async () => {
  const out = await runCascade({
    candidates: [providers[0], providers[1]],
    payload: { messages: [] },
    callModel: fakeCaller({ local: '', gemini: 'solid answer' }),
    verify: nonEmpty
  });
  assert.equal(out.routing.chosen, 'gemini');
  assert.equal(out.routing.escalations, 1);
  assert.ok(out.routing.estCost > 0);
});

test('all candidates failing returns last answer flagged exhausted', async () => {
  const out = await runCascade({
    candidates: [providers[0], providers[1]],
    payload: { messages: [] },
    callModel: fakeCaller({ local: '', gemini: '' }),
    verify: nonEmpty
  });
  assert.equal(out.routing.exhausted, true);
  assert.equal(out.routing.attempts.length, 2);
});

test('a throwing model call is treated as a failed attempt and escalates', async () => {
  const out = await runCascade({
    candidates: [providers[0], providers[1]],
    payload: { messages: [] },
    callModel: async (p) => { if (p.id === 'local') throw new Error('offline'); return { content: 'ok', tokensIn: 10, tokensOut: 5 }; },
    verify: nonEmpty
  });
  assert.equal(out.routing.chosen, 'gemini');
  assert.equal(out.routing.attempts[0].error, 'offline');
});

test('orchestrate end-to-end: O(1) routes local first; JSON verifier forces escalation', async () => {
  // Task needs a JSON block; local returns prose (fails), gemini returns JSON (passes).
  const out = await orchestrate({
    task: { taskType: 'tag', text: 'tag this' },
    payload: { messages: [{ role: 'user', content: 'tag this' }] },
    providers,
    verifySpec: { expectJson: true }
  }, {
    callModel: fakeCaller({ local: 'no json here', gemini: '```json\n{"tags":["a"]}\n```' })
  });
  assert.equal(out.classification.class, 'O(1)');
  assert.equal(out.routing.chosen, 'gemini');
  assert.equal(out.routing.escalations, 1);
});

test('orchestrate respects hard privacy: sensitive O(n^2) with only hosted strong → no candidate', async () => {
  const out = await orchestrate({
    task: { taskType: 'decision_debate', text: 'debate' }, // sensitive + O(n^2)
    payload: { messages: [] },
    providers // only groq is strong, and it is hosted/not sensitivityOK
  }, { callModel: fakeCaller({ groq: 'answer' }), policy: 'hard' });
  assert.equal(out.routing.chosen, null);
  assert.match(out.routing.reason, /privacy|no enabled provider/);
});
