# OrchestratorLLM

> A local-first LLM router and cost-aware cascade. Classifies a task's difficulty
> (its "Big O" class), then routes it to the **cheapest enabled model that can
> handle it** — verifying the output and escalating only when the cheap model
> falls short. Privacy is a hard constraint, not a cost input.

Built to be consumed by [DevTracker](../DevTracker) (and any OpenAI-compatible
client) as a single drop-in provider.

## Why

You have several models available — a free local model, free hosted tiers, maybe
a paid frontier model. Sending every task to the strongest one is wasteful; using
only the cheapest gives weak results on hard tasks. OrchestratorLLM makes the
routing decision for you: match each task to the least-expensive model good
enough for it, and pay for the strong model **only** on the tasks that provably
need it.

This is the LLM-router / model-cascade pattern (cf. FrugalGPT's cost cascade and
RouteLLM), specialized for a privacy-first, offline-capable, 8 GB-friendly setup.

## The "Big O" of a task

Two signals drive routing — difficulty (which model is *smart enough*) and size
(how many tokens → cost):

| Class | Meaning | Example tasks | Default target |
|---|---|---|---|
| **O(1)** | trivial / mechanical | tag, extract, reformat, conflict "NONE" check | local `qwen2.5-coder:3b` |
| **O(log n)** | light reasoning | draft a ticket, summarize a session | local 3b/7b or Groq |
| **O(n)** | moderate reasoning | review one decision / component | Groq 70B, Gemini Flash |
| **O(n²)** | hard, cross-cutting | steel-man an architecture debate | best hosted available |

## How it works

1. **Classify** — heuristic-first (task type + length are usually enough); the
   local model only disambiguates the unclear cases. Emits `{ class, estTokens, sensitivity }`.
2. **Route** — pick the cheapest **enabled** provider whose tier ≥ the task class,
   from a registry of providers tagged with `{ location, tier, sensitivityOK, followsFormat, costPer1k }`.
3. **Cascade** — run it, run a cheap **verifier** (schema/quality gate; the local
   model doubles as the gate), and **escalate one tier on failure**.
4. **Guard** — the Privacy Guard is a hard gate: a *sensitive* task never leaves
   the machine without explicit opt-in, even if that means a weaker local answer.
5. **Log** — every routing decision is recorded (model, class, tokens, cost) and
   is overridable by the human.

## Consumption

OrchestratorLLM exposes an **OpenAI-compatible** `POST /v1/chat/completions`.
DevTracker adds it as one provider; all routing happens behind that endpoint, so
no client needs to know the mechanism.

See [`docs/DESIGN.md`](docs/DESIGN.md) for the full design, the open decisions,
and the build plan. Architecture: [`docs/architecture.drawio`](docs/architecture.drawio);
request lifecycle: [`docs/request-lifecycle.drawio`](docs/request-lifecycle.drawio).

## Status

**MVP built (2026-07-20).** Tracked as project **ORCH** in DevTracker.

- `src/` — library core: `tiers`, `classifier`, `registry`, `privacy`, `router`,
  `verify`, `cascade`, `orchestrator`, plus an OpenAI-compatible `server.js` facade.
- `npm test` — 19 passing (`node --test`): classifier, registry, router, cascade
  (pass-first / escalate-once / exhausted / throwing-model), hard-privacy.
- **Integrated into DevTracker** as "smart routing" — a copy of the core is
  vendored at `DevTracker/js/orchestrator/`; DevTracker tags each provider with
  routing metadata, routes its AI calls through the cascade, and logs every
  routing decision (model · Big O class · escalations · tokens · cost) to the
  Home timeline. Toggle in DevTracker → AI settings.

The four design ADRs (classifier / routing / privacy / deployment) remain
**proposed** in DevTracker — the MVP was built against the recommended options
(hybrid · cascade · hard privacy · library-core + facade) but the calls are the
tech lead's to ratify or redirect. Open: ORCH-6 persistent telemetry store.

Run the facade standalone:
```bash
ORCH_PROVIDERS='[{"id":"local","tier":"cheap","location":"local","endpoint":"http://localhost:11434/v1/chat/completions","model":"qwen2.5-coder:3b"}]' npm run serve
```
