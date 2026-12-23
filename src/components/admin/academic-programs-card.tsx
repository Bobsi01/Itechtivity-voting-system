"use client";

import { useEffect, useState } from "react";
import { BookOpen, ChevronDown, Plus, Trash2, Check, RefreshCw, X } from "lucide-react";
import { ActionMenu } from "@/components/ui/action-menu";
import { ConfirmDialog, staffButton } from "@/components/staff/staff-ui";
import { describeApiError } from "@/lib/http/api-error";
import { staffFetch } from "@/lib/http/staff-fetch";
import { toast } from "sonner";

interface AcademicProgramItem {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  order: number;
}

export function AcademicProgramsCard() {

  const [programs, setPrograms] = useState<AcademicProgramItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [hasLoadError, setHasLoadError] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [programToDelete, setProgramToDelete] = useState<{ id: string; code: string } | null>(null);

  // New program form state
  const [newCode, setNewCode] = useState<string>("");
  const [newName, setNewName] = useState<string>("");

  const fetchPrograms = async () => {

    setIsLoading(true);
    try {
      const res = await staffFetch("/api/admin/programs");
      const data = await res.json();
      if (res.ok && data.success && Array.isArray(data.programs)) {
        setPrograms(data.programs);
        setHasLoadError(false);
      } else {
        setHasLoadError(true);
      }
    } catch (err) {
      setHasLoadError(true);
      console.warn("Failed to fetch programs:", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchPrograms();
  }, []);

  const handleCreateProgram = async (e: React.FormEvent) => {

    e.preventDefault();

    const trimmedCode = newCode.trim().toUpperCase();
    const trimmedName = newName.trim();

    if (!trimmedCode || !trimmedName) {
      toast.error("Please enter both program code and full program title");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await staffFetch("/api/admin/programs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: trimmedCode,
          name: trimmedName,
          order: programs.length + 1,
        }),
      });

      const data = await res.json();

      if (res.ok && data.success) {
        toast.success(`Program ${trimmedCode} added successfully`);
        setNewCode("");
        setNewName("");
        fetchPrograms();
      } else {
        toast.error(describeApiError(res.status, data, "Use 2 to 15 characters for the code and 2 to 100 for the name.", res.headers.get("Retry-After")));
      }
    } catch (err) {
      toast.error("Network error creating program");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleActive = async (id: string, currentStatus: boolean) => {

    try {
      const res = await staffFetch("/api/admin/programs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, isActive: !currentStatus }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Program status updated`);
        fetchPrograms();
      } else {
        toast.error(describeApiError(res.status, data, "The program was not changed. Try again.", res.headers.get("Retry-After")));
      }
    } catch (err) {
      toast.error("Network error updating program");
    }
  };

  const handleDeleteProgram = async (id: string, code: string) => {

    try {
      const res = await staffFetch(`/api/admin/programs?id=${id}`, {
        method: "DELETE",
      });

      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Program ${code} deleted`);
        fetchPrograms();
      } else {
        toast.error(describeApiError(res.status, data, "The program was not deleted. Try again.", res.headers.get("Retry-After")));
      }
    } catch (err) {
      toast.error("Network error deleting program");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-neutral-700">
          Active programs appear in the registration desk picker.
        </p>
        <button
          type="button"
          onClick={fetchPrograms}
          disabled={isLoading}
          aria-label="Refresh programs"
          title="Refresh programs"
          className={staffButton.icon}
        >
          <RefreshCw aria-hidden="true" className={isLoading ? "animate-spin motion-reduce:animate-none" : ""} />
        </button>
      </div>

      {/* 2-Column Responsive Layout for Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Column 1: Add New Program Form */}
        <details className="group rounded-md border border-neutral-300 bg-(--card)">
          <summary className="min-h-11 px-4 py-3 flex items-center justify-between gap-2 cursor-pointer font-semibold text-base tracking-tight text-neutral-900 list-none [&::-webkit-details-marker]:hidden touch-manipulation select-none">
            <span className="flex items-center gap-2"><Plus aria-hidden="true" className="size-4" />Add a program</span>
            <ChevronDown className="w-4 h-4 text-neutral-700 flex-shrink-0 transition-transform group-open:rotate-180" />
          </summary>
        <form onSubmit={handleCreateProgram} className="border-t border-neutral-200 p-4 space-y-3">

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-sm font-semibold text-neutral-900" htmlFor="academic-programs-card-field-1">
                Code
              </label>
              <input
                id="academic-programs-card-field-1"
                name="programCode"
                type="text"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                placeholder="e.g. BSCS"
                required
                minLength={2}
                maxLength={15}
                aria-describedby="academic-programs-code-hint"
                className="w-full px-3 py-2 text-base font-mono border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
              />
              <p id="academic-programs-code-hint" className="text-xs text-neutral-600">2 to 15 characters</p>
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="text-sm font-semibold text-neutral-900" htmlFor="academic-programs-card-field-2">
                Full name
              </label>
              <input
                id="academic-programs-card-field-2"
                name="programName"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. BS in Computer Science"
                required
                minLength={2}
                maxLength={100}
                className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
              />
            </div>
          </div>

          <div className="flex justify-between items-center gap-2 pt-1">
            <div className="text-sm text-neutral-600 min-w-0">
              Preview: <strong className="font-bold text-neutral-900">{newCode ? `${newCode} - ${newName || "Full Degree Name"}` : "BSCS - BS in Computer Science"}</strong>
            </div>

            <button
              type="submit"
              disabled={isSubmitting || !newCode.trim() || !newName.trim()}
              className={staffButton.ink}
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{isSubmitting ? "Adding..." : "Add program"}</span>
            </button>
          </div>
        </form>

        </details>

        {/* Column 2: Existing Programs Table */}
        <div className="rounded-md border border-neutral-300 bg-(--card) overflow-hidden">
          <div className="flex flex-wrap items-baseline gap-x-2 border-b border-dashed border-neutral-300 px-4 py-3">
            <h2 className="font-(family-name:--font-display) text-lg font-extrabold leading-tight text-neutral-900">Programs</h2>
            <span className="text-sm text-neutral-600 tabular-nums">
              {programs.filter((program) => program.isActive).length} of {programs.length} active
            </span>
          </div>

          {programs.length === 0 ? (
            <div role="status" className="p-8 text-center text-sm text-neutral-700">
              {hasLoadError
                ? "Could not load programs. Refresh to try again."
                : isLoading ? "Loading programs..." : "No programs yet. Add one so the desk can pick it."}
            </div>
          ) : (
            <div className="divide-y divide-neutral-200">
            {programs.map((prog) => (
              <div
                key={prog.id}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="select-text text-sm font-semibold text-neutral-900">
                    <span className="mr-2 font-mono">{prog.code}</span>
                    {prog.name}
                  </p>
                  <p className="text-xs text-neutral-600">{prog.isActive ? "Shown in the desk picker" : "Hidden from the desk picker"}</p>
                </div>
                <ActionMenu
                  label={`Actions for ${prog.code}`}
                  iconOnly
                  groups={[
                    {
                      items: [
                        {
                          label: prog.isActive ? "Hide from picker" : "Show in picker",
                          icon: prog.isActive ? X : Check,
                          onSelect: () => void handleToggleActive(prog.id, prog.isActive),
                        },
                      ],
                    },
                    {
                      items: [
                        {
                          label: "Delete program",
                          icon: Trash2,
                          tone: "danger",
                          onSelect: () => setProgramToDelete({ id: prog.id, code: prog.code }),
                        },
                      ],
                    },
                  ]}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>

    <ConfirmDialog
      isOpen={programToDelete !== null}
      title="Delete this program?"
      body={
        <>
          <strong className="font-mono text-neutral-900">{programToDelete?.code}</strong> is removed from the desk picker for good.
          To keep it for later, hide it instead.
        </>
      }
      confirmLabel="Delete program"
      onCancel={() => setProgramToDelete(null)}
      onConfirm={() => {
        const target = programToDelete;
        setProgramToDelete(null);
        if (target) void handleDeleteProgram(target.id, target.code);
      }}
    />
  </div>
);
}
