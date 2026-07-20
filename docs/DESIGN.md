# OrchestratorLLM — Design

## 1. Goal & invariants

Route each task to the cheapest model that can do it well, escalating only on
demonstrated failure, so a mix of local + free-tier + paid models is used
optimally.

**Invariants:**
- **Privacy is a hard constraint.** Sensitive content never leaves the machine
  without an explicit per-request opt-in — not traded off against cost.
- **Runs on 8 GB.** The orchestrator, classifier, and verifier all run on a small
  local model (`qwen2.5-coder:3b`), with a pure-heuristic fallback when no local
  model is available (fully offline).
- **OpenAI-compatible in and out.** Consumes providers that speak
  `/chat/completions`; exposes the same, so it is a drop-in provider for DevTracker
  and any other client.
- **Human-in-command.** Every routing decision is observable and overridable; the
  orchestrator proposes routing, it does not lock the human out.

## 2. Components

- **Facade** — `POST /v1/chat/completions`. Accepts an optional `x-orch-hint`
  (task type, sensitivity) so callers like DevTracker can pass what they already
  know (e.g. "this is a decision debate → O(n²), sensitive").
- **Provider Registry** — each provider: `{ id, endpoint, apiKey, enabled, location: local|hosted, tier: cheap|mid|strong, sensitivityOK: bool, followsFormat: bool, costPer1kTok }`.
- **Classifier** — heuristic-first; local-LLM disambiguation for unclear cases.
  Output: `{ class: O(1)|O(log n)|O(n)|O(n²), estTokens, sensitivity: low|high }`.
- **Router** — cheapest enabled provider with `tier ≥ class`, filtered by the
  Privacy Guard.
- **Cascade Executor** — run → verify → escalate one tier on failure (bounded
  retries). The verifier is a cheap gate: JSON-schema validation for
  structured-output tasks, else a one-line local-model "does this answer the
  task? y/n".
- **Privacy Guard** — hard gate applied before any hosted call.
- **Telemetry** — append-only routing log: `{ ts, taskType, class, chosen, escalations, tokensIn, tokensOut, estCost }`.

## 3. Open decisions (for the tech lead — see ADRs in DevTracker)

- **ORCH-ADR-001 — Classifier strategy:** heuristic-only · local-LLM-only ·
  **hybrid** (heuristic + local-LLM fallback).
- **ORCH-ADR-002 — Routing strategy:** one-shot routing · **cost-aware cascade**
  (verify + escalate).
- **ORCH-ADR-003 — Privacy policy:** **hard constraint** (sensitive stays local /
  prompt) · cost-weighted (sensitivity as one factor).
- **ORCH-ADR-004 — Deployment shape:** standalone OpenAI-compatible service ·
  embeddable JS library · both (library core + thin service wrapper).

Recommendations are captured as the first option's framing but the calls are the
tech lead's.

## 4. Build plan (ORCH-1…7)

1. **ORCH-1** Provider registry + capability schema.
2. **ORCH-2** Task classifier with Big O tiers (heuristic + local LLM).
3. **ORCH-3** Cost-aware cascade router (verify + escalate).
4. **ORCH-4** Privacy guard (hard constraint).
5. **ORCH-5** OpenAI-compatible facade endpoint.
6. **ORCH-6** Routing telemetry + cost log.
7. **ORCH-7** DevTracker integration (add as one provider; surface routing metadata).

## 5. DevTracker integration

DevTracker already supports multiple OpenAI-compatible providers. Integration is:
add OrchestratorLLM's facade as a single provider; optionally pass `x-orch-hint`
from each call site (decision debate = O(n²)+sensitive, AC-tick = O(1), etc.).
DevTracker's prompt-library token tracking feeds real cost data back into the
registry's `costPer1kTok`.
