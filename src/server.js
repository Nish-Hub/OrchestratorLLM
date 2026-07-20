// Thin OpenAI-compatible facade (ORCH-5). Exposes POST /v1/chat/completions and
// runs the orchestrator behind it, so any OpenAI client (DevTracker included)
// consumes routing transparently. Loopback-only by default; set ORCH_TOKEN to
// require a bearer token before exposing beyond localhost.
//
// Providers are supplied via ORCH_PROVIDERS (JSON array) — same shape as the
// registry expects. Real model calls use Node's global fetch (Node 18+).

import http from 'node:http';
import { orchestrate } from './orchestrator.js';
import { estTokens } from './classifier.js';

const PORT = Number(process.env.PORT || 8790);
const HOST = process.env.HOST || '127.0.0.1';
const TOKEN = process.env.ORCH_TOKEN || '';
const POLICY = process.env.ORCH_POLICY || 'hard';
const PROVIDERS = JSON.parse(process.env.ORCH_PROVIDERS || '[]');

async function callModel(provider, payload) {
  const headers = { 'Content-Type': 'application/json' };
  if (provider.apiKey) headers.Authorization = 'Bearer ' + provider.apiKey;
  const r = await fetch(provider.endpoint, { method: 'POST', headers, body: JSON.stringify(payload) });
  if (!r.ok) throw new Error(`provider ${provider.id} → HTTP ${r.status}`);
  const data = await r.json();
  const content = data.choices?.[0]?.message?.content || data.output_text || '';
  return {
    content,
    tokensIn: data.usage?.prompt_tokens ?? estTokens(JSON.stringify(payload.messages || '')),
    tokensOut: data.usage?.completion_tokens ?? estTokens(content)
  };
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true });
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return send(res, 404, { error: { message: 'not found' } });
  if (TOKEN && req.headers.authorization !== `Bearer ${TOKEN}`) return send(res, 401, { error: { message: 'unauthorized' } });

  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 2e6) req.destroy(); });
  req.on('end', async () => {
    let body;
    try { body = JSON.parse(raw || '{}'); } catch { return send(res, 400, { error: { message: 'invalid JSON' } }); }
    const hint = {};
    if (req.headers['x-orch-class']) hint.class = req.headers['x-orch-class'];
    if (req.headers['x-orch-sensitivity']) hint.sensitivity = req.headers['x-orch-sensitivity'];
    const lastUser = [...(body.messages || [])].reverse().find(m => m.role === 'user');
    try {
      const out = await orchestrate({
        task: { taskType: req.headers['x-orch-task'] || '', text: lastUser?.content || '', hint },
        payload: { messages: body.messages, temperature: body.temperature },
        providers: PROVIDERS
      }, { callModel, policy: POLICY });
      if (!out.routing.chosen) return send(res, 422, { error: { message: out.routing.reason || 'no provider available' } });
      send(res, 200, {
        id: 'orch-' + Date.now(),
        object: 'chat.completion',
        model: out.routing.chosen,
        choices: [{ index: 0, message: { role: 'assistant', content: out.content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: out.routing.tokensIn, completion_tokens: out.routing.tokensOut, total_tokens: out.routing.tokensIn + out.routing.tokensOut },
        x_orchestrator: { class: out.classification.class, chosen: out.routing.chosen, tier: out.routing.chosenTier, escalations: out.routing.escalations, estCost: out.routing.estCost }
      });
    } catch (err) {
      send(res, 500, { error: { message: err.message } });
    }
  });
});

if (import.meta.url === `file://${process.argv[1]}`) {
  server.listen(PORT, HOST, () => {
    console.log(`OrchestratorLLM facade on http://${HOST}:${PORT}/v1/chat/completions ${TOKEN ? '(token required)' : '(loopback, no auth)'} · policy=${POLICY} · ${PROVIDERS.length} providers`);
  });
}

export { server, callModel };
