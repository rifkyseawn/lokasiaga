# Sprint 5 Workflows Implementation Plan

> **For agentic workers:** Use subagent-driven-development or executing-plans; track the steps below.

**Goal:** Connect Posko, Petugas, and Warga workflows to existing route handlers.

**Architecture:** Preserve the Sprint 4 map and shell. Give Posko tabs, officer mutations, and citizen actions separate UI components; coordinate the visible map and dashboard refresh in `src/app/page.tsx`.

**Tech Stack:** Next.js, React, Tailwind, Vitest, Playwright browser smoke.

## Global Constraints

No change to API contracts, graph, seed, or database schema. Preserve Pasal 8 labels. Reset and write smoke only on a separate demo database. No print implementation, Dexie, or service worker. Do not stage the existing lockfile edit.

### Task 1: Posko

- [x] Add evidence extraction/rendering tests in `tests/sprint5-evidence.test.ts` (missing feeds, verbatim Semeru, mapped Rektek), run red, implement `src/components/PoskoPanel.tsx` and `WhatIfPanel.tsx`, run green.
- [x] `PoskoPanel` consumes `priority: ReactNode`, `overview: Record<string, unknown> | null`, `overviewMeta: ApiMeta | null`. It owns keyboard tabs and does not mutate live assets.

### Task 2: Officer

- [x] Test photo validation and multipart payload in `tests/sprint5-officer.test.ts`, run red, implement `src/components/OfficerAuthModal.tsx`, run green.
- [x] Modal consumes nullable officer session and selected asset, uses same-origin login/logout/status/reset, emits session change and a successful-mutation notification for refresh.

### Task 3: Warga

- [x] Test stale latest-only request handling and reachable/GeoJSON selection in `tests/sprint5-public.test.ts`. Implement `src/components/PublicVillageView.tsx` and public workflow helpers after red.
- [x] Page guards shared route ownership through view/mode changes, forwards GPS marker and zone result, passes render slots for existing zone and village detail, and refreshes dashboard after a report.

### Task 4: Integrate and verify

- [x] Wire the three components in `src/app/page.tsx`, keeping the existing shell and map. Run `npx vitest run` and `npm run build`.
- [x] On disposable local PostgreSQL and storage, verify clicks in desktop/mobile Chromium, record pass/fail and upstream gaps in `HANDOFF.md`.
