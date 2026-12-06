---
name: nextjs-app-router
description: >-
  Provides best practices, patterns, and boundaries for Next.js 16 App Router.
  Use when creating or modifying routes, Edge Middleware, Server Components, Client Components,
  or API Route Handlers in the Next.js App Router. Do not use for visual styling,
  cryptographic token hashing, or PDF rendering layout.
---

# Next.js 16 App Router Engineering Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)  
> **Assisted by:** OpenAI Codex and Google Gemini

---

## 1. Component Boundary Hierarchy
1. **Server Components by Default:** Fetch initial data or verify user sessions directly on the server (`src/app/exhibitor/page.tsx`, `src/app/admin/page.tsx`, `src/app/production/page.tsx`, `src/app/registration/page.tsx`).
2. **Push `'use client'` to Leaf/Workspace Components:** Only mark components requiring browser state or hardware APIs as `'use client'` (`src/components/exhibitor/mobile-scanner.tsx`, `src/components/ui/qr-scanner.tsx`, `src/components/notifications/version-update-modal.tsx`).
3. **Never Pass Server-Only Secrets Across Boundaries:** Never serialize TablesDB `users.passwordHash`, `ticket_stubs.signatureHash`, or environment secrets to Client Components. Return explicit DTOs.

## 2. Async Request APIs (`params` & `searchParams`)

In Next.js 16 (resolve the exact installed version from `package.json`), both page `searchParams`/`params` and dynamic Route Handler `context.params` are Promises and must be awaited:

```tsx
// src/app/exhibitor/page.tsx
interface ExhibitorPageProps {
  searchParams?: Promise<{ tab?: string }>;
}

export default async function ExhibitorPage({ searchParams }: ExhibitorPageProps) {

  const resolvedParams = searchParams ? await searchParams : undefined;
  const currentTab = resolvedParams?.tab === 'config' ? 'config' : 'scanner';

  return <main data-active-tab={currentTab} />;
}
```

```typescript
// src/app/api/production/files/[filename]/route.ts
import { NextResponse } from 'next/server';

interface RouteContext {
  params: Promise<{ filename: string }>;
}

export async function GET(request: Request, context: RouteContext) {

  const { filename } = await context.params;
  const download = new URL(request.url).searchParams.get('download') === '1';

  return NextResponse.json({ filename, download });
}
```

## 3. Edge Middleware Perimeter & Dual-Stage Session Verification

* **Edge Perimeter (`src/middleware.ts`):** Verifies the `itech2027_session` cookie HMAC-SHA256 signature via Web Crypto (`crypto.subtle`), checks `Date.now() > session.expiresAt`, and enforces coarse route-role boundaries across `/admin`, `/production`, `/registration`, `/exhibitor`, `/presentation`, and `/api/*`. Public API exemptions: `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/presets` (dev-only), `/api/cards/validate`, and `/api/health/warm`.
* **Handler / Page Verification (`src/lib/auth/session.ts`):**
  - `getVerifiedSessionClaims()`: Fast in-memory HMAC and `expiresAt` check on the session cookie before running pre-DB QR verification.
  - `getCurrentUser()`: Re-validates live `accountVersion` (`user.$updatedAt`), `role`, and `boothId` against `itech2027-core.users` via `src/lib/db/tablesdb.ts` so password resets or booth reassignments revoke stale sessions immediately.
* **Defense-in-Depth Rule:** Always verify session and role inside every Route Handler even when `src/middleware.ts` protects the path.

## 4. Route Organization (`src/app/`)

Production deploys onto Appwrite Sites SSR (`itechtivity-2027-site`, `node-26`, `buildSpecification: 's-4vcpu-4gb'`) using flat role-based routes (no `(auth)` or `(dashboard)` route groups) and REST-style Route Handlers (mutations do **not** use `'use server'` Server Actions):

```text
src/app/
├── admin/
├── exhibitor/
├── login/
├── notifications/
├── presentation/
├── production/
├── projects/
├── registration/
├── validate/
└── api/
    ├── admin/
    ├── auth/
    ├── booths/
    ├── cards/
    ├── exhibitor/
    ├── health/warm/route.ts
    ├── history/
    ├── production/
    ├── programs/
    ├── registration/
    └── vote/route.ts
```

`GET /api/health/warm` (used by `keep-warm-orchestrator`) authenticates requests with a timing-safe `X-Keep-Warm-Secret` header match against `KEEP_WARM_SECRET`.

## 5. Authenticated, Bounded Route Handler Pattern (`src/app/api/vote/route.ts`)

Follow the exact pre-DB ordering so invalid or tampered requests never hit Appwrite TablesDB:
1. Verify signed session claims (`getVerifiedSessionClaims`) and role (`EXHIBITOR` or `ADMIN`).
2. Enforce per-session input rate limit (`vote-input:${session.userId}:${session.accountVersion}`, 90/min) and validate `Idempotency-Key` via `validateIdempotencyKey` (`@/lib/security/idempotency`).
3. Parse bounded JSON with `readBoundedJson` (`@/lib/security/request-body`), validate with Zod (using Appwrite ID regex `^[a-zA-Z0-9_.-]+$` for `boothId`, never `.uuid()`), and enforce `EXHIBITOR` booth binding (`session.boothId === boothId`).
4. Verify QR HMAC signature in memory (`verifyStubPayload`).
5. Revalidate live user status (`getCurrentUser`), enforce secondary booth rate limit (`vote:${session.boothId || clientIp}`, 45/min), check idempotency receipt, and execute `runTablesDbTransaction`.

```typescript
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import { validateIdempotencyKey } from '@/lib/security/idempotency';
import { getCurrentUser, getVerifiedSessionClaims } from '@/lib/auth/session';
import { verifyStubPayload, getVerifiedHmacSecret } from '@/lib/crypto/stub-tokens';
import { rateLimiter, getClientIp } from '@/lib/security/rate-limiter';

const VoteRequestSchema = z.object({
  qrPayload: z.string().min(5).max(512),
  boothId: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9_.-]+$/),
});

export async function POST(request: Request) {

  const session = await getVerifiedSessionClaims();
  if (!session) {
    return NextResponse.json({ success: false, error: 'UNAUTHENTICATED' }, { status: 401 });
  }
  if (session.role !== 'EXHIBITOR' && session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'FORBIDDEN_ROLE' }, { status: 403 });
  }

  const clientIp = getClientIp(request);
  const inputLimit = rateLimiter.check(`vote-input:${session.userId}:${session.accountVersion}`, 90, 60 * 1000);
  if (!inputLimit.allowed) {
    return NextResponse.json({ success: false, error: 'RATE_LIMIT_EXCEEDED' }, { status: 429 });
  }

  const rawIdempotencyKey = validateIdempotencyKey(request.headers.get('idempotency-key'));
  if (!rawIdempotencyKey) {
    return NextResponse.json({ success: false, error: 'MISSING_IDEMPOTENCY_KEY' }, { status: 400 });
  }

  try {
    const body = await readBoundedJson(request);
    const parsed = VoteRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'INVALID_PAYLOAD_FORMAT' }, { status: 400 });
    }

    const { qrPayload, boothId } = parsed.data;
    if (session.role === 'EXHIBITOR' && session.boothId !== boothId) {
      return NextResponse.json({ success: false, error: 'FORBIDDEN_BOOTH_MISMATCH' }, { status: 403 });
    }

    // Verify QR HMAC signature in memory before touching Appwrite TablesDB
    const cryptoCheck = verifyStubPayload(qrPayload.trim(), getVerifiedHmacSecret());
    if (!cryptoCheck.isValid || !cryptoCheck.data) {
      return NextResponse.json({ success: false, error: 'TAMPERED_OR_INVALID_QR_CODE' }, { status: 400 });
    }

    if (!await getCurrentUser()) {
      return NextResponse.json({ success: false, error: 'UNAUTHENTICATED' }, { status: 401 });
    }

    const boothLimit = rateLimiter.check(`vote:${session.boothId || clientIp}`, 45, 60 * 1000);
    if (!boothLimit.allowed) {
      return NextResponse.json({ success: false, error: 'RATE_LIMIT_EXCEEDED' }, { status: 429 });
    }

    // Proceed to idempotency lookup and runTablesDbTransaction (see qr-crypto-idempotency skill)
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return NextResponse.json({ success: false, error: 'VOTE_PROCESSING_ERROR' }, { status: 500 });
  }
}
```
