"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, staffButton } from "@/components/staff/staff-ui";
import { describeApiError } from "@/lib/http/api-error";
import { staffFetch } from "@/lib/http/staff-fetch";

const MembersResponseSchema = z.object({
  success: z.literal(true),
  members: z.array(z.object({ id: z.string(), fullName: z.string(), email: z.string(), isLead: z.boolean() })),
});

type Member = z.infer<typeof MembersResponseSchema>["members"][number];

interface BoothMembersProps {
  boothId: string;
  boothCode: string;
  onRemoved: () => void;
}

export function BoothMembers({ boothId, boothCode, onRemoved }: BoothMembersProps) {

  const [members, setMembers] = useState<Member[] | null>(null);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [pending, setPending] = useState<Member | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const loadMembers = useCallback(async () => {

    try {
      const res = await staffFetch(`/api/admin/booths/members?boothId=${encodeURIComponent(boothId)}`);
      const parsed = MembersResponseSchema.safeParse(await res.json());
      setHasLoadError(!res.ok || !parsed.success);
      if (parsed.success) setMembers(parsed.data.members);
    } catch (error) {
      console.warn("Failed to load booth accounts:", error);
      setHasLoadError(true);
    }
  }, [boothId]);

  useEffect(() => {

    loadMembers();
  }, [loadMembers]);

  // The booth form also closes on Escape, so the key is taken before it gets there
  useEffect(() => {

    if (!pending) return;

    function cancelOnEscape(event: KeyboardEvent) {

      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setPending(null);
    }

    window.addEventListener("keydown", cancelOnEscape, true);
    return () => window.removeEventListener("keydown", cancelOnEscape, true);
  }, [pending]);

  const removeMember = async (member: Member) => {

    setIsRemoving(true);
    try {
      const res = await staffFetch("/api/admin/booths/members", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ boothId, userId: member.id }),
      });
      const data: unknown = await res.json();

      if (res.ok) {
        toast.success(`${member.fullName} was removed.`);
        headingRef.current?.focus();
        onRemoved();
      } else {
        toast.error(describeApiError(res.status, data, "The account was not removed. Try again.", res.headers.get("Retry-After")));
      }
    } catch (error) {
      console.warn("Failed to remove a booth account:", error);
      toast.error("No connection. Check the list, then try again.");
    } finally {
      // Read the list again either way: someone else may have changed it
      await loadMembers();
      setPending(null);
      setIsRemoving(false);
    }
  };

  return (
    <section aria-labelledby="booth-members-heading" className="space-y-2 border-t border-neutral-200 pt-3">
      <h4 id="booth-members-heading" ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-neutral-900">
        Booth accounts
      </h4>

      {hasLoadError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-neutral-700">
          <span>Could not load the accounts.</span>
          <button type="button" onClick={loadMembers} className={staffButton.secondary}>
            Try again
          </button>
        </div>
      )}

      {!members ? (
        !hasLoadError && <p role="status" className="text-sm text-neutral-600">Loading accounts</p>
      ) : members.length === 0 ? (
        <p className="text-sm text-neutral-600">No accounts yet.</p>
      ) : (
        <ul className="divide-y divide-neutral-200">
          {members.map((member) => (
            <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0 flex-1 basis-40">
                <p className="break-words select-text text-sm font-semibold text-neutral-900">{member.fullName}</p>
                <p className="break-all select-text text-sm text-neutral-600">{member.email}</p>
                {member.isLead && <p className="text-xs text-neutral-600">Lead account. Change it in the booth form.</p>}
              </div>
              {!member.isLead && (
                <button
                  type="button"
                  onClick={() => setPending(member)}
                  aria-label={`Remove ${member.fullName}`}
                  className={staffButton.secondary}
                >
                  <Trash2 aria-hidden="true" />
                  <span>Remove</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        isOpen={pending !== null}
        title="Remove this account?"
        body={
          <p className="break-words">
            {pending?.fullName} ({pending?.email}) is removed from booth {boothCode} and signed out at once. Votes they scanned stay counted.
          </p>
        }
        confirmLabel="Remove account"
        isBusy={isRemoving}
        onConfirm={() => {
          if (pending) removeMember(pending);
        }}
        onCancel={() => setPending(null)}
      />
    </section>
  );
}
