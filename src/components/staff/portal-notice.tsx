"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

function PortalNoticeText() {

  const searchParams = useSearchParams();

  if (searchParams.get("notice") !== "other-role") return null;

  return (
    <p role="status" className="mb-3 rounded border-[1.5px] border-(--on-field) p-3 text-sm font-medium text-(--card)">
      The page you asked for belongs to another role, so we opened your own portal.
    </p>
  );
}

/** Explains the redirect when sign-in could not open the page that was asked for. */
export function PortalNotice() {

  return (
    <Suspense fallback={null}>
      <PortalNoticeText />
    </Suspense>
  );
}
