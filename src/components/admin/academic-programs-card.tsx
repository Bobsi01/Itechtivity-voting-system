"use client";

import { useEffect, useState } from "react";
import { BookOpen, ChevronDown, Plus, Trash2, Check, RefreshCw, X } from "lucide-react";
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
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [programToDelete, setProgramToDelete] = useState<{ id: string; code: string } | null>(null);

  // New program form state
  const [newCode, setNewCode] = useState<string>("");
  const [newName, setNewName] = useState<string>("");

  const fetchPrograms = async () => {

    setIsLoading(true);
    try {
      const res = await fetch("/api/admin/programs");
      const data = await res.json();
      if (res.ok && data.success && Array.isArray(data.programs)) {
        setPrograms(data.programs);
      }
    } catch (err) {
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
      const res = await fetch("/api/admin/programs", {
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
        toast.error(data.error || "Failed to create program");
      }
    } catch (err) {
      toast.error("Network error creating program");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleActive = async (id: string, currentStatus: boolean) => {

    try {
      const res = await fetch("/api/admin/programs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, isActive: !currentStatus }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Program status updated`);
        fetchPrograms();
      } else {
        toast.error("Failed to update status");
      }
    } catch (err) {
      toast.error("Network error updating program");
    }
  };

  const handleDeleteProgram = async (id: string, code: string) => {

    try {
      const res = await fetch(`/api/admin/programs?id=${id}`, {
        method: "DELETE",
      });

      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Program ${code} deleted`);
        fetchPrograms();
      } else {
        toast.error("Failed to delete program");
      }
    } catch (err) {
      toast.error("Network error deleting program");
    }
  };

  return (
    <div className="border border-neutral-300 rounded-lg p-5 space-y-5 bg-white">
      {/* Header Bar */}
      <div className="flex items-center justify-between border-b border-neutral-300 pb-3">
        <div className="flex items-center gap-2.5">
          <BookOpen className="w-5 h-5 text-neutral-800" strokeWidth={1.75} />
          <div>
            <h2 className="text-base font-semibold tracking-tight text-neutral-900">
              Academic Degree Programs
            </h2>
            <p className="text-xs text-neutral-600">
              Configured programs appear in the registration desk dropdown picker.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchPrograms}
          disabled={isLoading}
          className="p-2.5 border border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-900 hover:text-white hover:border-neutral-900 rounded min-h-[44px] min-w-[44px] flex items-center justify-center transition-colors touch-manipulation select-none"
          aria-label="Refresh programs"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* 2-Column Responsive Layout for Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Column 1: Add New Program Form */}
        <details className="group border border-neutral-300 rounded-lg bg-white">
          <summary className="min-h-11 px-4 py-3 flex items-center justify-between gap-2 cursor-pointer font-semibold text-base tracking-tight text-neutral-900 list-none [&::-webkit-details-marker]:hidden touch-manipulation select-none">
            <span>Add Academic Program</span>
            <ChevronDown className="w-4 h-4 text-neutral-700 flex-shrink-0 transition-transform group-open:rotate-180" />
          </summary>
        <form onSubmit={handleCreateProgram} className="border-t border-neutral-200 p-4 space-y-3">

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-neutral-700 uppercase tracking-wider" htmlFor="academic-programs-card-field-1">
                Abbreviation / Code *
              </label>
              <input
                id="academic-programs-card-field-1"
                name="programCode"
                type="text"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                placeholder="e.g. BSCS"
                required
                className="w-full px-3 py-2 text-base font-mono border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="text-xs font-semibold text-neutral-700 uppercase tracking-wider" htmlFor="academic-programs-card-field-2">
                Full Program Degree Name *
              </label>
              <input
                id="academic-programs-card-field-2"
                name="programName"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. BS in Computer Science"
                required
                className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
              />
            </div>
          </div>

          <div className="flex justify-between items-center gap-2 pt-1">
            <div className="text-xs text-neutral-600 font-mono min-w-0">
              Preview: <strong className="font-bold text-neutral-900">{newCode ? `${newCode} - ${newName || "Full Degree Name"}` : "BSCS - BS in Computer Science"}</strong>
            </div>

            <button
              type="submit"
              disabled={isSubmitting || !newCode.trim() || !newName.trim()}
              className="px-4 py-2 border-2 border-neutral-900 bg-neutral-900 text-white hover:bg-neutral-800 rounded font-semibold text-sm transition-all active:scale-[0.98] disabled:opacity-40 min-h-[44px] flex items-center gap-1.5 touch-manipulation select-none whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{isSubmitting ? "Adding..." : "Add Program"}</span>
            </button>
          </div>
        </form>

        </details>

        {/* Column 2: Existing Programs Table */}
        <div className="border border-neutral-300 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-neutral-300 bg-white flex items-center justify-between text-xs font-mono text-neutral-700">
            <span>Degree Programs ({programs.filter((program) => program.isActive).length} active / {programs.length} total)</span>

          </div>

          {programs.length === 0 ? (
            <div className="p-8 text-center text-xs text-neutral-600 font-mono">
              No academic programs configured.
            </div>
          ) : (
            <div className="divide-y divide-neutral-200">
            {programs.map((prog) => (
              <div
                key={prog.id}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
              >
                <div className="min-w-0 flex items-center gap-3">
                  <span className="font-mono text-xs font-bold border border-neutral-300 px-2.5 py-1 rounded text-neutral-900 select-text">
                    {prog.code}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-neutral-900 select-text">
                      {prog.name}
                    </p>

                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleActive(prog.id, prog.isActive)}
                    className={`px-3 py-1.5 border rounded text-xs font-semibold transition-colors min-h-[44px] flex items-center gap-1.5 touch-manipulation select-none ${
                      prog.isActive
                        ? "border-neutral-900 text-neutral-900"
                        : "border-neutral-300 text-neutral-600"
                    }`}
                  >
                    {prog.isActive ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                    <span>{prog.isActive ? "Active in Picker" : "Disabled"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setProgramToDelete({ id: prog.id, code: prog.code })}
                    className="p-2 border border-neutral-300 bg-white text-neutral-900 hover:border-neutral-900 hover:bg-neutral-900 hover:text-white active:bg-neutral-800 rounded min-h-[44px] min-w-[44px] flex items-center justify-center transition-colors touch-manipulation select-none"
                    aria-label={`Delete ${prog.code}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>

    {/* Delete Program Confirmation Modal */}
    {programToDelete && (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-program-dialog-title"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
      >
        <div className="bg-white border border-neutral-300 rounded-lg max-w-md w-full p-6 space-y-4 shadow-lg">
          <h3 id="delete-program-dialog-title" className="text-base font-bold text-neutral-900 uppercase">
            Delete Academic Program?
          </h3>
          <p className="text-xs text-neutral-600 leading-relaxed font-mono">
            Are you sure you want to delete program <strong className="text-neutral-900 font-bold">{programToDelete.code}</strong>? This action cannot be undone.
          </p>
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setProgramToDelete(null)}
              className="px-4 py-2 border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900 rounded text-xs font-semibold transition-colors min-h-[44px] touch-manipulation select-none"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const target = programToDelete;
                setProgramToDelete(null);
                handleDeleteProgram(target.id, target.code);
              }}
              className="px-4 py-2 border-2 border-neutral-900 bg-neutral-900 text-white hover:bg-neutral-800 active:bg-black rounded text-xs font-bold uppercase tracking-wider transition-colors min-h-[44px] touch-manipulation select-none"
            >
              Confirm Delete
            </button>
          </div>
        </div>
      </div>
    )}
  </div>
);
}
