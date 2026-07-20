import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, resolveSensitivity, estTokens } from '../src/classifier.js';

test('known task types map to their Big O class', async () => {
  assert.equal((await classify({ taskType: 'ac_tick', text: 'tick 2' })).class, 'O(1)');
  assert.equal((await classify({ taskType: 'ticket_draft', text: 'draft it' })).class, 'O(log n)');
  assert.equal((await classify({ taskType: 'decision_review', text: 'review' })).class, 'O(n)');
  assert.equal((await classify({ taskType: 'decision_debate', text: 'debate' })).class, 'O(n^2)');
});

test('a valid caller hint overrides everything', async () => {
  const c = await classify({ taskType: 'ac_tick', text: 'x', hint: { class: 'O(n^2)' } });
  assert.equal(c.class, 'O(n^2)');
  assert.equal(c.via, 'hint');
});

test('unknown task falls back to size, and uses the LLM only when allowed', async () => {
  assert.equal((await classify({ text: 'word '.repeat(200) })).class, 'O(log n)'); // ~250 tok
  assert.equal((await classify({ text: 'word '.repeat(1000) })).class, 'O(n)');     // ~1250 tok
  const c = await classify({ text: 'ambiguous' }, { allowLlm: true, llmClassify: async () => 'O(n^2)' });
  assert.equal(c.class, 'O(n^2)');
  assert.equal(c.via, 'llm');
});

test('a throwing LLM classifier is ignored, heuristic stands', async () => {
  const c = await classify({ text: 'short' }, { allowLlm: true, llmClassify: async () => { throw new Error('down'); } });
  assert.equal(c.via, 'heuristic');
  assert.equal(c.class, 'O(1)');
});

test('sensitivity is privacy-first: unknown → high, flagged tasks → high, plain → low', () => {
  assert.equal(resolveSensitivity({ taskType: 'decision_debate' }), 'high');
  assert.equal(resolveSensitivity({ taskType: 'ticket_draft' }), 'low');
  assert.equal(resolveSensitivity({ text: 'mystery' }), 'high');
  assert.equal(resolveSensitivity({ taskType: 'x', hint: { sensitivity: 'low' } }), 'low');
});

test('estTokens approximates ~4 chars per token', () => {
  assert.equal(estTokens('abcd'), 1);
  assert.equal(estTokens('a'.repeat(40)), 10);
});
