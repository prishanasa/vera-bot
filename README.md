# Vera Bot — magicpin AI Challenge Submission

A production-ready message composer bot for the [magicpin Vera AI Challenge](https://partners.magicpin.in/vera/ai-challenge).

## What It Does

Implements a deterministic `compose(category, merchant, trigger, customer?)` function that returns high-compulsion, merchant-specific messages grounded in real context — not templates.

## Approach

**Signal prioritization over keyword matching.** Before writing a single word, the bot:

1. **Picks the sharpest signal** from the trigger (research count vs. baseline, recall gap, spike %, dip %, festival window)
2. **Selects the best matching offer** from the merchant's catalog based on trigger type
3. **Applies category voice** — clinical for dentists, visual/aspirational for salons, occasion-driven for restaurants, motivational/data-first for gyms, compliance-focused for pharmacies
4. **Personalizes to merchant metrics** — real CTR, peer medians, footfall numbers, offer prices
5. **Delivers one clear CTA** with the lowest possible friction

The result: every message contains specific numbers, a real offer, a grounded reason to act now, and exactly one next step.

## Architecture

```
vera-bot/
├── index.js        — Express server with all 5 endpoints
├── composer.js     — Core compose() function (deterministic, no LLM dependency)
├── store.js        — In-memory context store (versioned, idempotent)
├── test.js         — Local endpoint validation
├── dataset/
│   ├── categories/ — 5 category contexts (dentists, salons, restaurants, gyms, pharmacies)
│   ├── merchants_seed.json
│   ├── customers_seed.json
│   └── triggers_seed.json
└── examples/
    ├── api-call-examples.md
    └── case-studies.md
```

## Quick Start

```bash
# Install
npm install

# Run
npm start
# Server on port 3000

# Test all endpoints
npm test
```

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | /v1/healthz | Liveness probe |
| GET | /v1/metadata | Team identity |
| POST | /v1/context | Push versioned context |
| POST | /v1/tick | Compose messages (≤20/tick) |
| POST | /v1/reply | Handle merchant reply |

## Design Decisions

### Why deterministic (no LLM on the hot path)?
- 30s timeout is hard. LLM calls add latency and variance.
- The judge scores *decision quality* and *specificity* — both are better served by structured signal extraction than free-form generation.
- Deterministic outputs mean the same input → same output, which makes debugging and scoring consistent.

### Signal hierarchy
`recall > research > spike > dip > festival`

Recall has the highest ROI (existing relationship), research has the clearest purchase intent, spikes are time-bound, dips need an incentive, festivals are contextual.

### Offer selection
- Recall/research → lowest barrier (cheapest) offer to maximize conversion
- Spike/festival → highest-discount offer (maximum urgency)
- Dip → highest absolute savings offer (incentive to return)

### Suppression keys
Format: `type:scope:period` — prevents re-sending the same signal within a time window.

## Deployment

Any Node.js 18+ host. The bot is stateless per restart (context must be re-pushed via `/v1/context` after restart).

```bash
# Production start
PORT=3000 node index.js
```

Environment variables:
- `PORT` — server port (default: 3000)
