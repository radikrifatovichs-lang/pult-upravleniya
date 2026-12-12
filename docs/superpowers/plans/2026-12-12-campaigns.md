# Кампании WB Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Закрытая таблица кампаний с экономикой, подтверждением ставок и версий стратегии.
**Architecture:** Vanilla frontend, owner-only Supabase API, immutable command queue, Hermes collector/executor. Data and credentials never enter public files.
**Tech Stack:** JS modules, Deno, PostgreSQL, Python, Playwright.
**Spec:** ../specs/2026-12-12-campaigns.md (approved in chat 12.12.2026).

## Global Constraints
- CPC no phrase bids. CPM cluster bids only with confirmed manual capability.
- Unknown metrics are null, not zero. Advertising attribution is not profit.
- Existing narrow phrase writer and advisory observer stay unchanged.
- Concrete server/credential activation remains separately approved.

## Review Focus
- Missing conversions and zero denominators: metrics tests.
- Logout during refresh/confirmation: browser tests, generation guard.
- Replay, concurrent writes, expired/stale versions: API and SQL tests.
- Mixed campaigns and associated attribution: collector tests.
- Unknown external mutation outcome: executor tests; no retry.

### Task 1: Metric and action contracts
**Files:** campaigns-model.mjs, tests/campaigns.test.mjs.
**Interfaces:** metrics(rows), validateAction(campaign, action), validateStrategy(campaign, strategy).
- [x] Write failing tests for attribution, buyouts, bid units/capabilities, strategies.
- [x] Run node --test tests/campaigns.test.mjs (RED).
- [x] Implement pure contracts, run tests (GREEN).

### Task 2: Private data and immutable commands
**Files:** supabase/functions/pult-campaigns/{core.mjs,index.ts}, supabase/migrations/202612120001_campaigns.sql, tests/campaigns-api.test.mjs.
**Interfaces:** owner GET dashboard, POST preview/confirm; worker publish/work/claim/finish.
- [x] Write auth/freshness/version/replay tests, run RED.
- [x] Implement RLS-only service store and atomic CAS/claim, run GREEN.

### Task 3: Table and exact confirmations
**Files:** campaigns.js, index.html, app.js, style.css, sw.js, tests/browser_campaigns.py.
**Interfaces:** PultCampaigns.mount({request,hasSession}), open(), close().
- [x] Write browser checks for filters, views, forms, logout, offline and mobile.
- [x] Implement effective/management views, details, preview/confirm workflows.
- [x] Verify browser and existing approval/session/offline suites.

### Task 4: Hermes bridge and execution package
**Files:** ops/campaigns/{bridge.py,DEPLOY.md}, tests/test_campaigns_bridge.py.
**Interfaces:** transform(snapshot,bidder_state,buyouts), execute(command,read,write,journal).
- [x] Write collection, stale old bids, bounds, and unknown-result tests (RED).
- [x] Implement collector, exact writer and typed strategy evaluator; GREEN.
- [x] Prepare activation commands and private config template without secrets.
- [x] Fresh independent review; fix important findings and verify suite.

## Execution notes
User approved implementation and previously selected Pages; no repeated workflow approval. Existing source lacks git metadata; cloned public repo and created feature/campaigns worktree. No write credentials or Supabase management tool available here: prepare and test package before any activation request.
