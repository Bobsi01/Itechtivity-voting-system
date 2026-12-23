---
name: nextjs-app-router
description: >-
  Procedures and templates for Next.js App Router work in this repository: Server and Client
  Component boundaries, async params, the request perimeter, and authenticated Route Handlers.
  Use when creating or modifying pages, layouts, Route Handlers, or src/middleware.ts.
  Do not use for visual styling, QR signing, or PDF layout.
---

# Next.js App Router Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)
> **Assisted by:** OpenAI Codex and Google Gemini

Policy lives in [architecture 1](../../rules/architecture.md#1-app-router-boundaries) and the [security rules](../../rules/security.md); this skill is the procedure. Read the installed Next.js version from `package.json` before relying on version-specific behavior.

## 1. Choosing a component boundary

1. Start as a Server Component. Load initial data and check the session on the server (for example `src/app/exhibitor/page.tsx`).
2. Move only the interactive part into a `'use client'` leaf (for example `src/components/exhibitor/mobile-scanner.tsx`, `src/components/ui/qr-scanner.tsx`).
3. Pass the client leaf an explicit DTO containing only the fields it renders. Never pass whole rows from `users` or `ticket_stubs`.
4. Keep public client bundles small: do not import `zod` into public client components, load jsQR through `loadJsQR` (`src/lib/scanner/decode-image.ts`), and animate with `m` inside `motion-provider.tsx`, never the full `motion` component. `scripts/measure-route-js.mjs` reports JavaScript per route.

## 2. Async request APIs

`params`, `searchParams`, and Route Handler `context.params` are Promises; await them.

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
// src/app/api/production/files/[filename]/route.ts (condensed)
import { NextResponse } from 'next/server';

interface RouteContext {
  params: Promise<{ filename: string }>;
}

export async function GET(request: Request, context: RouteContext) {

  const { filename } = await context.params;
  const isDownload = new URL(request.url).searchParams.get('download') === '1';

  // Validate filename against a strict pattern before any lookup
  return NextResponse.json({ filename, isDownload });
}
```

## 3. Request perimeter and session verification

- `src/middleware.ts` verifies the `itech2027_session` HMAC with Web Crypto (`crypto.subtle`), rejects expired sessions, and applies the coarse role matrix from [security 4.1](../../rules/security.md#41-route-matrix) (all rows except `/api/exhibitor/*`, see OI-9 in the [open issues](../../README.md#open-issues)). When you add a route, update the matrix in the rule, the middleware, and the handler's own role check in the same change.
- Inside handlers and pages, use `src/lib/auth/session.ts`:
  - `getVerifiedSessionClaims()`: in-memory signature and expiry check. Call first, before any database work.
  - `getCurrentUser()`: re-reads the user row and confirms `accountVersion`, `role`, and `boothId` are still current. Call before the first database mutation.
- Always re-check the role in the handler even when middleware covers the path.

## 4. Authenticated mutation handler template

Order matters: cheap, in-memory rejections run before anything touches TablesDB. For vote redemption and card binding, follow the exact pipeline in [qr-crypto-idempotency](../qr-crypto-idempotency/SKILL.md) instead of this template.

```typescript
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser, getVerifiedSessionClaims } from '@/lib/auth/session';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import { rateLimiter } from '@/lib/security/rate-limiter';

const UpdateBoothRequestSchema = z.object({
  boothId: z.string().trim().regex(/^[a-zA-Z0-9_.-]{1,64}$/),
  projectTitle: z.string().trim().min(1).max(200),
}).strict();

export async function POST(request: Request) {

  // Phase 1: in-memory session, role, and rate checks
  const session = await getVerifiedSessionClaims();
  if (!session) {
    return NextResponse.json({ success: false, error: 'UNAUTHENTICATED' }, { status: 401 });
  }
  if (session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'FORBIDDEN_ROLE' }, { status: 403 });
  }
  const rateCheck = rateLimiter.check(`booth-update:${session.userId}`, 30, 60 * 1000);
  if (!rateCheck.allowed) {
    return NextResponse.json({ success: false, error: 'RATE_LIMIT_EXCEEDED' }, { status: 429 });
  }

  try {
    // Phase 2: bounded parse and schema validation
    const parsed = UpdateBoothRequestSchema.safeParse(await readBoundedJson(request));
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'INVALID_PAYLOAD_FORMAT' }, { status: 400 });
    }

    // Phase 3: live account check, then the transaction
    if (!await getCurrentUser()) {
      return NextResponse.json({ success: false, error: 'UNAUTHENTICATED' }, { status: 401 });
    }
    // runTablesDbTransaction(...) with explicitly mapped fields, plus recordAuditLog

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Booth update failed:', error);
    return NextResponse.json({ success: false, error: 'BOOTH_UPDATE_FAILED' }, { status: 500 });
  }
}
```

## 5. Route layout

Routes are flat and role-based under `src/app/` (no route groups); APIs live under `src/app/api/`. See [repository_map.md](../../../repository_map.md) for the current list.

## 6. Verification

`npx tsc --noEmit`, `npm run lint -- --max-warnings=0`, and `npm run build`; add the lifecycle suites from [AGENTS.md](../../../AGENTS.md#verification-and-delivery) when the handler touches votes, cards, or stubs.
