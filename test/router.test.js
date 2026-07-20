import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry } from '../src/registry.js';
import { route } from '../src/router.js';
import { normalizeProvider } from '../src/registry.js';

const providers = [
  { id: 'local', tier: 'cheap', location: 'local', costPer1k: 0 },
  { id: 'groq', tier: 'strong', location: 'hosted', costPer1k: 0.6 },
  { id: 'gemini', tier: 'mid', location: 'hosted', costPer1k: 0.3 }
];

test('registry defaults: local is sensitivity-safe and free, hosted is not', () => {
  const local = normalizeProvider({ id: 'l', tier: 'cheap', location: 'local' });
  const hosted = normalizeProvider({ id: 'h', tier: 'mid', location: 'hosted' });
  assert.equal(local.sensitivityOK, true);
  assert.equal(local.costPer1k, 0);
  assert.equal(hosted.sensitivityOK, false);
});

test('registry rejects an invalid tier', () => {
  assert.throws(() => createRegistry([{ id: 'x', tier: 'ultra', location: 'local' }]));
});

test('O(1) low-sensitivity task orders cheapest-first across all tiers', () => {
  const reg = createRegistry(providers);
  const { candidates } = route({ class: 'O(1)', sensitivity: 'low' }, reg);
  assert.deepEqual(candidates.map(c => c.id), ['local', 'gemini', 'groq']);
});

test('O(n^2) requires a strong provider', () => {
  const reg = createRegistry(providers);
  const { candidates } = route({ class: 'O(n^2)', sensitivity: 'low' }, reg);
  assert.deepEqual(candidates.map(c => c.id), ['groq']);
});

test('hard privacy drops hosted providers for a sensitive task', () => {
  const reg = createRegistry(providers);
  const { candidates } = route({ class: 'O(n)', sensitivity: 'high' }, reg, { policy: 'hard' });
  // Only local qualifies by sensitivity — but local is tier cheap < mid needed for O(n),
  // so nothing qualifies: the guard must not leak a hosted provider.
  assert.equal(candidates.length, 0);
});

test('prompt policy flags needsConsent when hosted options were dropped', () => {
  const reg = createRegistry(providers);
  const { needsConsent } = route({ class: 'O(n)', sensitivity: 'high' }, reg, { policy: 'prompt' });
  assert.equal(needsConsent, true);
});

test('disabled providers are excluded', () => {
  const reg = createRegistry([{ ...providers[0], enabled: false }, providers[1]]);
  const { candidates } = route({ class: 'O(1)', sensitivity: 'low' }, reg);
  assert.deepEqual(candidates.map(c => c.id), ['groq']);
});
