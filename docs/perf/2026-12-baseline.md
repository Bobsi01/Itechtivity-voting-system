# Performance baseline, December 2026

Base: `Production` at `868cc89`. Plan: [2026-12-10-performance-capacity](../superpowers/plans/2026-12-10-performance-capacity.md).

## Client JavaScript per route (measured)

Source: `node scripts/measure-route-js.mjs` on the local production build `HSrw5ng88joETlBMI9bAF` (2026-12-10). Route figures exclude the shared root chunks.

| Route | gzip KB | raw KB | files |
|---|---|---|---|
| `/exhibitor` | 150 | 475 | 8 |
| `/registration` | 143 | 455 | 7 |
| `/admin` | 124 | 425 | 7 |
| `/validate` | 111 | 317 | 6 |
| `/projects` | 106 | 329 | 7 |
| `/production` | 91 | 300 | 5 |
| `/presentation` | 79 | 264 | 4 |
| `/` | 71 | 201 | 6 |
| `/login` | 51 | 176 | 3 |
| `/notifications` | 27 | 90 | 3 |
| shared root chunks | 129 | 433 | - |

## Appwrite calls (counted from source)

| Path | Sequential calls before response | Notes |
|---|---|---|
| `POST /api/vote` | 16 | plus 2 fire-and-forget calls and 2 `compute-leaderboard-snapshot` executions |
| `POST /api/registration/bind` | about 17 | one call per staged write |
| `GET /api/booths` (exhibitor) | 4 waves, 6 calls | run twice per vote on the scanning device |
| `/projects` view | 1 wave, 3 list calls | no cache |

## Latency under load

`UNVERIFIED`. The k6 ramp (`scripts/stress-test-prod.js`) needs an isolated Appwrite project and site; none was available, and `.env` points at production. Run Task 0 Steps 3-5 of the plan before the event and record p50/p95 per role here.
