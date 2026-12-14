# @localsink/web

The localsink web UI: a React + Vite single-page app for browsing, searching
and live-tailing logs.

This package isn't published. Its build is bundled into
[`localsink`](../localsink) and served from the same origin as the API, so
`npx localsink` is all users need. This README is for working on the UI.

## Stack

- **React 19** with the [React Compiler](https://react.dev/learn/react-compiler) (enabled via `react({ compiler: true })` in `vite.config.ts`, powered by `oxc-transform-react`)
- **Vite** for dev server and production build
- **Tailwind CSS v4** (via `@tailwindcss/vite`)
- **Vitest** in browser mode (Playwright / headless Chromium) for unit specs

## Develop

Run from anywhere in the workspace:

```sh
pnpm --filter @localsink/web dev      # vite dev server (default :5173)
pnpm --filter @localsink/web build    # produces dist/ for static serving
pnpm --filter @localsink/web preview  # vite preview of the production bundle
pnpm --filter @localsink/web test     # vitest in headless chromium
```

The dev server proxies `/api` and `/mcp` to a localsink server on `:3000`
(override with `VITE_API_TARGET`), so start one in another terminal with
`pnpm --filter localsink dev`. `pnpm --filter localsink seed` gives it sample
logs, and `pnpm --filter localsink emit` streams new ones for the live tail.

Browser-level end-to-end tests live in [`@localsink/e2e`](../e2e).

## Live tail

The viewer orders by insertion ID, independent of the event time shown in the
row. It keeps at most 1,000 mounted entries. Scrolling up holds incoming rows
separately. Once the pending buffer overflows or history evicts the live edge,
the viewer switches to one-row connectivity checks. Scroll down to refill or
choose **↓ live** to jump to the newest page. Explicit pause stops automatic
tail requests. Changing filters while paused loads one snapshot.

Live polls request 150 rows. Catch-up pages fetch up to 450 rows and append
at most 150 at a time while pinned. If the viewer is still behind after
a full window of work, it requests the newest page. Older rows remain
available by scrolling up. The reducer in `src/lib/tail-state.ts` owns window
transitions and the hook owns request lifetimes.

### Revealing pending logs

Clicking the count or scrolling to the bottom reveals up to 150 received rows
per task. Pause or scroll up to interrupt. A paused reader can reveal the
remainder without a network request. Resume drains a pinned queue before
polling again. The [production workload](../e2e/README.md#viewer-benchmark)
compares these operations independently of the test suite.

A Chromium trace of a full window showed that committing the 1,000 new rows
through layout effects took 257 ms, including 225 ms of style and layout.
React rendering took 79 ms. A transition cannot split the commit, so the
viewer publishes separate batches. This favors time to first update and
responsiveness over time to the final row.

See [viewer measurements](PERFORMANCE.md) for the workload, raw samples and
trade-offs behind the publication limit.

## Search and keyboard navigation

Search updates the current URL after 250 ms. Facet clicks create history
entries and preserve pending text. Back and Forward restore the query in
the destination URL. During a filter change the previous results stay in
place and cannot be interacted with. If the request takes longer than
200 ms, an overlay dims the rows and identifies their previous filters.
A failed replacement clears them and offers a retry.

Tab enters the list at one disclosure, initially the newest row. Use Up,
Down, Home and End to move within the mounted window. Enter and Space
toggle details. An expanded entry retains its state while its ID stays
mounted. Evicting a focused row transfers focus to the nearest retained
entry without moving the viewport.

## Browser contract

The CLI bundles this UI with its matching server. The API client trusts that
versioned contract, checks HTTP failures and pagination invariants, and leaves
full schema checks to tests. Keep production value imports confined to
`@localsink/contract/wire`. The Vite build checks browser chunks for Zod and
dynamic function construction.
