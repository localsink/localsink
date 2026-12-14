# Viewer measurements

Measured 2026-12-13 with Node 26.15.0 and headless Chromium 160.0.8195.19 on
an Intel Core i7-9750H, Darwin 24.6.0. These are local observations from
[the opt-in workload](../e2e/README.md#viewer-benchmark). They are sensitive
to hardware, browser scheduling, layout and the content of each row.

## Revealing 1,000 pending logs

Keep 150 rows per publication. Across both actions and passes the median
longest main-thread task fell from **287.5 ms to 57.5 ms**. The first click
update arrived in about 59 ms. Seeing the last ID took about 694 ms, up from
285 ms. Each batch requires another commit and scroll adjustment. A user
can now stop the reveal partway through, including when disconnected.

The baseline was the pre-batching viewer. It already memoized log entries
and limited live updates to 150 rows, but returning to the bottom published
all pending rows in a single commit. Both production JS bundles ran with
the same final stylesheet and local backend. The first pass started with
the baseline. The second pass reversed the order. Each run used nested
attributes, decreasing timestamps and an excluded service every 31st write.
The database supplied the expected matching IDs. The 1,000-row window was
refilled after fast-forward before each reveal.

Times below are milliseconds. First and final measure DOM publication, so
they exclude paint. Key measures a Shift round trip dispatched by Playwright
25 ms after initiating the action. A scroll event can run after that key.
The key measurement includes automation overhead.

| Build    | Pass | Action | First | Final | Longest task | Key |
| -------- | ---- | ------ | ----: | ----: | -----------: | --: |
| Baseline | 1    | Click  |   285 |   285 |          284 | 341 |
| Final    | 1    | Click  |    58 |   694 |           57 | 111 |
| Baseline | 1    | Scroll |   345 |   345 |          290 |   1 |
| Final    | 1    | Scroll |   111 |   754 |           58 |   2 |
| Final    | 2    | Click  |    60 |   693 |           60 | 111 |
| Baseline | 2    | Click  |   285 |   285 |          285 | 345 |
| Final    | 2    | Scroll |   112 |   756 |           57 |   1 |
| Baseline | 2    | Scroll |   349 |   349 |          292 |  44 |

The final build produced seven updates per reveal. Both builds ended with
the latest 1,000 matching IDs. One live poll followed each reveal. Tasks around 60 ms can still miss
frames. A separate 200-row trial on the performance branch finished click
reveals in 582 and 571 ms with longest tasks of 73 and 74 ms. With 150 rows,
the same branch took 696 and 692 ms with longest tasks of 60 and 60 ms.
The corresponding key times were 126 and 123 ms versus 106 and 105 ms.

A separate Chromium check typed `abc` after publication began. All three
characters appeared in the search input before the seventh update. The
debounced URL and empty filtered result stayed current afterward.

## Rendering and layout

A separate profiling build used React’s profiling renderer, a Profiler around
the list and an entry render counter. Chromium traces used deterministic
in-page log responses. Before batching, rendering took 79 ms for click and
76 ms for scroll. Commit through layout effects took 257 and 251 ms. Of
that, style and layout accounted for 225 and 220 ms. The synchronous work
alone exceeded the goal, so a transition could not meet it.

On the final build both actions produced seven row-changing commits.
The profiler observed eight total list commits on click and ten on scroll,
including updates with no row renders. The entry counter recorded 1,001
and 1,007 renders respectively, including changing which disclosure was
tabbable as focused rows were evicted. Moving the tab stop by one via
ArrowUp rendered exactly two entries. Only one disclosure had tab index 0.

## Bursts

Each cell gives the time to the last ID and longest task in milliseconds.
The burst starts with the resume action after the writes. Each 1,000-row
burst used three requests and ended with 1,000 rows. A 5,000-row burst used
four requests and left 150 rows after fast-forward. Earlier history is
available by scrolling up.

| Build    | Pass |  1,000 A |  1,000 B |  1,000 C |    5,000 |
| -------- | ---- | -------: | -------: | -------: | -------: |
| Baseline | 1    | 836 / 63 | 807 / 60 | 851 / 58 | 902 / 69 |
| Final    | 1    | 842 / 65 | 820 / 60 | 841 / 59 | 924 / 70 |
| Final    | 2    | 818 / 67 | 814 / 59 | 855 / 59 | 932 / 74 |
| Baseline | 2    | 824 / 65 | 802 / 60 | 851 / 60 | 902 / 67 |

The six ordinary burst times had medians of 830 ms and 830.5 ms. The
larger burst took 22–30 ms longer in the final build. Two runs per build
are insufficient to establish whether that difference is persistent.

## Sustained writes

Each rate ran for four seconds against the in-memory database behind the
production SPA. Rates count matching writes. Lag runs from writer stop
until Playwright observes the final ID. Requests count the logs endpoint.
Every window matched the expected suffix and peaked at 1,000 mounted rows.
The long task observer only reports tasks of at least 50 ms.

| Target/s | Achieved/s | Requests | Last ID lag (ms) | Longest task (ms) | Final rows | Used JS heap (MiB) |
| -------: | ---------: | -------: | ---------------: | ----------------: | ---------: | -----------------: |
|       10 |         10 |        4 |                4 |               <50 |      1,000 |                 18 |
|      100 |        100 |        4 |              178 |                56 |      1,000 |                 21 |
|      500 |        500 |        7 |              417 |                60 |      1,000 |                 35 |
|    1,000 |      1,000 |       10 |              824 |                72 |        650 |                 28 |

For the next 60 seconds two pages shared one backend writing 100 matching
logs/s. The live reader used 55 requests, finished 268 ms after the writer,
and retained the latest 1,000 rows. Its longest task was 58 ms. The reader
scrolled away from the live edge held its position for all 6,000 writes.
It used 61 requests including connectivity probes and the explicit jump.
The latest 50 matching rows were visible 612 ms after writer stop, including
the time spent checking the other reader. Its longest task was below 50 ms.

Used JS heap was 15 MiB after warm-up and 39 and 15 MiB on the live and
detached pages respectively at the end. Samples include collectible objects.
They provide a short-run trend and cannot rule out a slow leak.

## Packaging and scope

Formatting, type checking, lint, build and whitespace checks passed.
The post-review run passed 450 unit and browser tests, 17 integration tests
and 30 Chromium end-to-end tests.

After review, the packed CLI’s browser JavaScript measured 597,757 bytes raw
and 193,249 bytes gzipped. The original main build measured 218,053 bytes gzipped.
The audited baseline was already free of Zod and measured 191,877 bytes
gzipped. The build checked every browser chunk for Zod modules and known
dynamic code forms. A separate local tarball check covered the emitted JS
in both packages and imported the contract’s `./wire` export. Socket’s
external score remains unverified.

The viewer trusts individual row and license fields from its matching
backend. The browser checks HTTP, JSON container shape, ordering and ID
cursors. Server validation and full schema checks on successful test
fixtures remain in place. The existing event-time cursor validator still
rejects negative timestamps. The viewer’s ID ordering uses `0:<id>` cursors
and covers signed timestamps independently.
