"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import Image from "next/image";
import { Plus, RefreshCw, Edit2, Store, X, Search, ChevronLeft, ChevronRight, ChevronDown, Check, Upload, Trash2 } from "lucide-react";
import { useModalFocus } from "@/lib/ui/use-modal-focus";
import { toast } from "sonner";
import { MAP_SLOTS } from "@/lib/booths/map-slots";
import { BOOTH_PROGRAM_CODES } from "@/lib/booths/programs";
import { LOGO_FORMAT_MESSAGE } from "@/lib/booths/image-signature";
import { describeApiError } from "@/lib/http/api-error";
import { matchesSearch } from "@/lib/ui/search";
import { useBrokenImages } from "@/lib/ui/use-broken-images";
import { staffFetch } from "@/lib/http/staff-fetch";
import { BoothSticker } from "@/components/staff/booth-sticker";
import { Panel, staffButton } from "@/components/staff/staff-ui";
import { BoothMembers } from "@/components/admin/booth-members";

interface ExhibitorAccountSummary {
  id: string;
  email: string;
  fullName: string;
}

interface BoothRecord {
  id: string;
  code: string;
  projectTitle: string;
  capstoneCategory: string;
  programCode: string | null;
  teamMembers: string | null;
  tableNumber: string | null;
  logoUrl?: string | null;
  mapSlot?: string | null;
  voteCount: number;
  exhibitors: ExhibitorAccountSummary[];
}

export function BoothManagementCard() {

  const [search, setSearch] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [booths, setBooths] = useState<BoothRecord[]>([]);
  const [programOptions, setProgramOptions] = useState<string[]>([...BOOTH_PROGRAM_CODES]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [hasLoadError, setHasLoadError] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState<boolean>(false);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingBooth, setEditingBooth] = useState<BoothRecord | null>(null);

  // Booth & Exhibitor Form State
  const [code, setCode] = useState<string>("");
  const [projectTitle, setProjectTitle] = useState<string>("");
  const [capstoneCategory, setCapstoneCategory] = useState<string>("");
  const [programCode, setProgramCode] = useState("");
  const [tableNumber, setTableNumber] = useState<string>("");
  const [mapSlot, setMapSlot] = useState<string>("");
  const [teamMembers, setTeamMembers] = useState<string>("");
  const [logoUrl, setLogoUrl] = useState<string>("");
  const [exhibitorEmail, setExhibitorEmail] = useState<string>("");
  const [leadEmail, setLeadEmail] = useState<string>("");
  const [exhibitorName, setExhibitorName] = useState<string>("");
  const [exhibitorPassword, setExhibitorPassword] = useState<string>("");
  const { usableImage, markBroken } = useBrokenImages();
  const previewLogo = usableImage(logoUrl);

  const fetchBooths = async () => {

    setIsLoading(true);
    try {
      const res = await staffFetch("/api/admin/booths");
      const data = await res.json();
      if (res.ok && data.success) {
        setBooths(data.booths);
        setHasLoadError(false);
      } else {
        setHasLoadError(true);
      }
    } catch (err) {
      console.warn("Failed to load capstone booths:", err);
      setHasLoadError(true);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchPrograms = useCallback(async () => {

    try {
      const res = await fetch("/api/programs");
      const data: { success?: boolean; programs?: Array<{ code: string }> } = await res.json();
      if (res.ok && data.success && Array.isArray(data.programs)) {
        const activeCodes = data.programs.map((program) => program.code).filter(Boolean);
        setProgramOptions(Array.from(new Set([...BOOTH_PROGRAM_CODES, ...activeCodes])));
      }
    } catch (err) {
      console.warn("Failed to load academic programs for booth selector:", err);
    }
  }, []);

  useEffect(() => {

    fetchBooths();
    fetchPrograms();
  }, [fetchPrograms]);

  const resetForm = useCallback(() => {

    setCode("");
    setProjectTitle("");
    setCapstoneCategory("");
    setProgramCode("");
    setTableNumber("");
    setMapSlot("");
    setTeamMembers("");
    setLogoUrl("");
    setExhibitorEmail("");
    setLeadEmail("");
    setExhibitorName("");
    setExhibitorPassword("");
  }, []);

  const handleCloseModal = useCallback(() => {

    setIsModalOpen(false);
    setEditingBooth(null);
    resetForm();
  }, [resetForm]);

  const boothDialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(isModalOpen, boothDialogRef, handleCloseModal);

  const handleOpenCreateModal = () => {

    setEditingBooth(null);
    resetForm();
    setIsModalOpen(true);
  };

  const handleSelectBoothForEdit = (booth: BoothRecord) => {

    const primaryExhibitor = booth.exhibitors[0];
    setEditingBooth(booth);
    setCode(booth.code);
    setProjectTitle(booth.projectTitle);
    setCapstoneCategory(booth.capstoneCategory);
    setProgramCode(booth.programCode || "");
    setTableNumber(booth.tableNumber || "");
    setMapSlot(booth.mapSlot || "");
    setTeamMembers(booth.teamMembers || "");
    setLogoUrl(booth.logoUrl || "");
    setExhibitorEmail(primaryExhibitor?.email || "");
    setLeadEmail(primaryExhibitor?.email || "");
    setExhibitorName(primaryExhibitor?.fullName || "");
    setExhibitorPassword("");
    setIsModalOpen(true);
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {

    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;

    // Cleared before any refusal, so picking the same file again still reports it
    input.value = "";

    if (file.type !== "image/png" && file.type !== "image/jpeg") {
      toast.error(LOGO_FORMAT_MESSAGE);
      return;
    }

    if (file.size > 3 * 1024 * 1024) {
      toast.error("Logo file size must be under 3MB.");
      return;
    }

    setIsUploadingLogo(true);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await staffFetch("/api/admin/booths/upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setLogoUrl(data.url);
        toast.success("Booth logo uploaded successfully.");
      } else {
        toast.error(describeApiError(res.status, data, "The logo was not uploaded. Try again.", res.headers.get("Retry-After")));
      }
    } catch (err) {
      console.warn("Upload network error:", err);
      toast.error("Network error while uploading logo.");
    } finally {
      setIsUploadingLogo(false);
    }
  };

  const handleSubmitBooth = async (e: React.FormEvent) => {

    e.preventDefault();

    if (!code.trim() || !projectTitle.trim() || !capstoneCategory.trim()) {
      toast.error("Booth code, project title, and category are required.");
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await staffFetch("/api/admin/booths", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intent: editingBooth ? "update" : "create",
          code: code.trim().toUpperCase(),
          projectTitle: projectTitle.trim(),
          capstoneCategory: capstoneCategory.trim(),
          programCode: programCode || null,
          tableNumber: tableNumber.trim() || undefined,
          mapSlot: mapSlot.trim() || "",
          teamMembers: teamMembers.trim() || undefined,
          logoUrl: logoUrl.trim() || null,
          exhibitorEmail: exhibitorEmail.trim() || undefined,
          exhibitorName: exhibitorName.trim() || undefined,
          exhibitorPassword: exhibitorPassword || undefined,
        }),
      });

      const data = await res.json();

      if (res.ok && data.success) {
        if (typeof data.warning === "string") {
          toast.warning(`Saved. ${data.warning}`, { duration: 10000 });
        } else {
          toast.success(`Booth ${data.booth.code} saved.`);
        }
        handleCloseModal();
        fetchBooths();
      } else {
        toast.error(describeApiError(
          res.status,
          data,
          "The booth was not saved. Check the code, title, category, email, and password.",
          res.headers.get("Retry-After")
        ));
      }
    } catch (err) {
      console.warn("Network error while saving booth:", err);
      toast.error("Network error while saving capstone booth.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredBooths = booths.filter((booth) =>
    matchesSearch(`${booth.code} ${booth.projectTitle} ${booth.capstoneCategory}`, search)
  );
  const pageSize = 12;
  const pageCount = Math.max(1, Math.ceil(filteredBooths.length / pageSize));
  const page = Math.min(pageIndex, pageCount - 1);

  return (
    <Panel
      title="Booths"
      icon={Store}
      meta={hasLoadError && booths.length === 0 ? undefined : `${booths.length} registered`}
      actions={
        <>
          <button
            type="button"
            onClick={fetchBooths}
            disabled={isLoading}
            aria-label="Refresh booths"
            title="Refresh booths"
            className={staffButton.icon}
          >
            <RefreshCw aria-hidden="true" className={isLoading ? "animate-spin motion-reduce:animate-none" : ""} />
          </button>
          <button type="button" onClick={handleOpenCreateModal} className={staffButton.primary}>
            <Plus aria-hidden="true" />
            <span>Add booth</span>
          </button>
        </>
      }
      flush
    >
      <div className="p-3">
        <label htmlFor="booth-registry-search" className="sr-only">Search booths</label>
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-500" />
          <input
            id="booth-registry-search"
            name="boothSearch"
            type="search"
            placeholder="Code or title"
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPageIndex(0); }}
            className="min-h-11 w-full rounded border border-neutral-300 bg-(--card) pl-9 pr-3 text-base text-neutral-900 placeholder:text-neutral-500 focus:border-neutral-900 focus:outline-none"
          />
        </div>
      </div>

      {isLoading && booths.length === 0 ? (
        <ul aria-busy="true" className="divide-y divide-neutral-200 border-t border-neutral-200">
          {[0, 1, 2, 3].map((index) => (
            <li key={index} className="flex items-center gap-3 px-4 py-3">
              <span className="size-[42px] shrink-0 animate-pulse rounded-full bg-neutral-100 motion-reduce:animate-none" />
              <span className="h-4 flex-1 animate-pulse rounded bg-neutral-100 motion-reduce:animate-none" />
            </li>
          ))}
          <li className="sr-only" role="status">Loading booths</li>
        </ul>
      ) : filteredBooths.length === 0 ? (
        <p role="status" className="border-t border-neutral-200 px-4 py-8 text-center text-sm text-neutral-700">
          {booths.length === 0 && hasLoadError
            ? "Could not load booths. Refresh to try again."
            : search ? "No booth matches that search." : "No booths yet. Add the first one."}
        </p>
      ) : (
        <ul className="divide-y divide-neutral-200 border-t border-neutral-200">
          {filteredBooths.slice(page * pageSize, (page + 1) * pageSize).map((booth) => {
            const scannerEmails = booth.exhibitors.map((user) => user.email).join(", ");
            const logo = usableImage(booth.logoUrl);
            return (
              <li key={booth.id} className="flex items-center gap-3 px-3 py-3 sm:px-4">
                {logo ? (
                  <span className="flex size-[42px] shrink-0 items-center justify-center overflow-hidden rounded-full border border-neutral-300 bg-(--card) p-1">
                    <Image src={logo} alt="" width={40} height={40} unoptimized onError={() => markBroken(logo)} className="size-full object-contain" />
                  </span>
                ) : (
                  <BoothSticker code={booth.code} />
                )}
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 break-words select-text text-sm font-semibold text-neutral-900">
                    {logo && <span className="mr-1.5 font-mono">{booth.code}</span>}
                    {booth.projectTitle}
                  </p>
                  <p className="break-words select-text text-xs text-neutral-600">
                    {[
                      booth.capstoneCategory,
                      booth.tableNumber ? `Table ${booth.tableNumber}` : "No table",
                      booth.mapSlot ? `Slot ${booth.mapSlot}` : "No floor slot",
                    ].join(", ")}
                  </p>
                  <p className="break-words select-text text-xs text-neutral-600">
                    {scannerEmails ? `Scanner: ${scannerEmails}` : "No scanner account"}
                  </p>
                </div>
                <span className="hidden shrink-0 select-text text-right font-mono text-sm font-bold tabular-nums text-neutral-900 sm:block">
                  {booth.voteCount}
                  <span className="block text-xs font-normal text-neutral-600">{booth.voteCount === 1 ? "vote" : "votes"}</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleSelectBoothForEdit(booth)}
                  aria-label={`Edit booth ${booth.code}`}
                  title={`Edit booth ${booth.code}`}
                  className={staffButton.icon}
                >
                  <Edit2 aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {pageCount > 1 && (
        <div className="flex items-center justify-between gap-2 border-t border-neutral-200 p-3 text-sm">
          <button
            type="button"
            aria-label="Previous page of booths"
            disabled={page === 0}
            onClick={() => setPageIndex(page - 1)}
            className={staffButton.secondary}
          >
            <ChevronLeft aria-hidden="true" />
            <span className="hidden sm:inline">Previous</span>
          </button>
          <span aria-live="polite" className="font-mono tabular-nums text-neutral-700">
            Page {page + 1} of {pageCount}
          </span>
          <button
            type="button"
            aria-label="Next page of booths"
            disabled={page + 1 >= pageCount}
            onClick={() => setPageIndex(page + 1)}
            className={staffButton.secondary}
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Accessible Modal Dialog for Add / Edit Booth */}
      {isModalOpen && (
        <div
          ref={boothDialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="booth-modal-title"
          className="fixed inset-0 h-dvh w-screen z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4 overflow-hidden backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              handleCloseModal();
            }
          }}
        >
          <div className="relative w-full max-w-xl bg-white border border-neutral-300 rounded-lg shadow-xl my-auto flex flex-col max-h-[92dvh] overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-neutral-300 px-4 sm:px-5 py-3.5 bg-white">
              <div className="flex items-center gap-2">
                <Store className="w-4 h-4 text-neutral-900" />
                <h3 id="booth-modal-title" className="font-(family-name:--font-display) text-xl font-extrabold leading-tight text-neutral-900">
                  {editingBooth ? `Edit Booth ${editingBooth.code}` : "Register New Capstone Booth"}
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCloseModal}
                className="p-2 border border-neutral-300 hover:border-neutral-900 rounded text-neutral-700 hover:text-neutral-900 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center touch-manipulation"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form Body */}
            <form onSubmit={handleSubmitBooth} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* Booth Stamp / Icon Logo Upload Control */}
              <div className="border border-neutral-300 rounded-lg p-3 sm:p-4 space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="text-sm font-semibold text-neutral-900">
                    Booth logo
                  </p>
                  <span className="text-xs text-neutral-600">
                    Printed on the cards
                  </span>
                </div>

                {logoUrl ? (
                  <div className="flex items-center gap-3.5">
                    {previewLogo ? (
                      <div className="w-16 h-16 rounded border border-neutral-300 p-1 flex items-center justify-center bg-white flex-shrink-0">
                        <Image
                          src={previewLogo}
                          alt="Booth logo preview"
                          width={64}
                          height={64}
                          unoptimized
                          onError={() => markBroken(previewLogo)}
                          className="w-full h-full object-contain"
                        />
                      </div>
                    ) : (
                      <BoothSticker code={code} size="regular" />
                    )}
                    <div className="space-y-1.5 flex-1 min-w-0">
                      <p className="text-xs font-mono text-neutral-700 truncate select-text">
                        {previewLogo ? "Logo attached" : "Logo cannot be shown"}
                      </p>
                      <div className="flex items-center gap-2 flex-wrap">
                        <label className="cursor-pointer inline-flex items-center gap-1 px-3 py-1.5 border border-neutral-300 hover:border-neutral-900 rounded text-xs font-semibold text-neutral-900 transition-colors min-h-[44px] touch-manipulation">
                          <Upload className="w-3.5 h-3.5" />
                          <span>Replace Logo</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg"
                            onChange={handleLogoUpload}
                            className="sr-only"
                            disabled={isUploadingLogo}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => setLogoUrl("")}
                          className="inline-flex items-center gap-1 px-3 py-1.5 border border-neutral-300 hover:border-neutral-900 rounded text-xs font-semibold text-neutral-800 transition-colors min-h-[44px] touch-manipulation"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="relative">
                    <label className="flex flex-col items-center justify-center border-2 border-dashed border-neutral-300 hover:border-neutral-900 rounded-lg p-4 text-center cursor-pointer transition-colors group">
                      {isUploadingLogo ? (
                        <div className="flex items-center gap-2 py-2 text-xs font-mono text-neutral-700">
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Uploading image to storage...</span>
                        </div>
                      ) : (
                        <>
                          <Upload className="w-5 h-5 text-neutral-600 group-hover:text-neutral-900 transition-colors mb-1" />
                          <span className="text-xs font-semibold text-neutral-900">
                            Click or tap to upload booth icon / logo
                          </span>
                          <span className="text-[11px] font-mono text-neutral-500 mt-0.5">
                            PNG or JPEG (Max 3MB)
                          </span>
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/png,image/jpeg"
                        onChange={handleLogoUpload}
                        className="sr-only"
                        disabled={isUploadingLogo}
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Booth Information Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-sm font-semibold text-neutral-900" htmlFor="booth-code-input">
                    Booth Code *
                  </label>
                  <input
                    id="booth-code-input"
                    name="code"
                    type="text"
                    placeholder="e.g. CS-09"
                    required
                    minLength={2}
                    maxLength={20}
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    autoCapitalize="characters"
                    disabled={Boolean(editingBooth)}
                    className="w-full px-3 py-2 text-base font-mono uppercase border border-neutral-300 rounded focus:outline-none focus:border-neutral-900 text-neutral-900 placeholder:text-neutral-500 min-h-[44px] disabled:opacity-60"
                  />
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label className="text-sm font-semibold text-neutral-900" htmlFor="booth-title-input">
                    Capstone Project Title *
                  </label>
                  <input
                    id="booth-title-input"
                    name="projectTitle"
                    type="text"
                    placeholder="e.g. SecureMesh Distributed Edge Firewall"
                    required
                    minLength={2}
                    maxLength={160}
                    aria-describedby="booth-title-hint"
                    value={projectTitle}
                    onChange={(e) => setProjectTitle(e.target.value)}
                    className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:outline-none focus:border-neutral-900 text-neutral-900 placeholder:text-neutral-500 min-h-[44px]"
                  />
                  <p id="booth-title-hint" className="text-xs text-neutral-600">2 to 160 characters</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-sm font-semibold text-neutral-900" htmlFor="booth-category-input">
                    Capstone Category *
                  </label>
                  <input
                    id="booth-category-input"
                    name="capstoneCategory"
                    type="text"
                    placeholder="e.g. Cybersecurity & AI"
                    required
                    minLength={2}
                    maxLength={100}
                    value={capstoneCategory}
                    onChange={(e) => setCapstoneCategory(e.target.value)}
                    className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:outline-none focus:border-neutral-900 text-neutral-900 placeholder:text-neutral-500 min-h-[44px]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-sm font-semibold text-neutral-900" htmlFor="booth-program-input">Academic Program</label>
                  <select id="booth-program-input" name="programCode" value={programCode} onChange={(event) => setProgramCode(event.target.value)} className="w-full min-h-11 rounded border border-neutral-300 px-3 py-2 text-base text-neutral-900">
                    <option value="">Not assigned</option>
                    {Array.from(new Set([...programOptions, ...(programCode ? [programCode] : [])])).map((program) => (
                      <option key={program} value={program}>{program}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-sm font-semibold text-neutral-900" htmlFor="booth-table-input">
                    Table Assignment
                  </label>
                  <input
                    id="booth-table-input"
                    name="tableNumber"
                    type="text"
                    placeholder="e.g. Booth-9"
                    maxLength={40}
                    value={tableNumber}
                    onChange={(e) => setTableNumber(e.target.value)}
                    className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:outline-none focus:border-neutral-900 text-neutral-900 placeholder:text-neutral-500 min-h-[44px]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-sm font-semibold text-neutral-900" htmlFor="booth-mapslot-input">
                    Venue Floor Slot
                  </label>
                  <select
                    id="booth-mapslot-input"
                    name="mapSlot"
                    value={mapSlot}
                    onChange={(e) => setMapSlot(e.target.value)}
                    className="w-full min-h-11 rounded border border-neutral-300 px-3 py-2 text-base text-neutral-900"
                  >
                    <option value="">Unassigned</option>
                    {MAP_SLOTS.map((slot) => {
                      const occupiedBy = booths.find((b) => b.mapSlot === slot && b.code !== code);
                      const isCurrent = editingBooth && editingBooth.mapSlot === slot;
                      const isOccupied = Boolean(occupiedBy);

                      return (
                        <option key={slot} value={slot} disabled={isOccupied}>
                          {slot}
                          {isCurrent ? " (Current Booth)" : ""}
                          {isOccupied && occupiedBy ? ` (Occupied - ${occupiedBy.code})` : ""}
                          {!isOccupied && !isCurrent ? " (Available)" : ""}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-sm font-semibold text-neutral-900" htmlFor="booth-team-input">
                  Team Members
                </label>
                <input
                  id="booth-team-input"
                  name="teamMembers"
                  type="text"
                  placeholder="e.g. Santos, Reyes, Cruz"
                  maxLength={300}
                  value={teamMembers}
                  onChange={(e) => setTeamMembers(e.target.value)}
                  className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:outline-none focus:border-neutral-900 text-neutral-900 placeholder:text-neutral-500 min-h-[44px]"
                />
              </div>

              {/* Exhibitor Scanner Account Section */}
              <details className="group border-t border-neutral-200 pt-1" open={!editingBooth}>
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-neutral-900 [&::-webkit-details-marker]:hidden">
                  <span>Scanner account{exhibitorEmail ? `: ${exhibitorEmail}` : ""}</span>
                  <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-neutral-700 transition-transform group-open:rotate-180" />
                </summary>
                <div className="space-y-3 pt-2">

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-sm font-semibold text-neutral-900" htmlFor="booth-email-input">
                      Login Email
                    </label>
                    <input
                      id="booth-email-input"
                      name="exhibitorEmail"
                      type="email"
                      inputMode="email"
                      autoCapitalize="none"
                      placeholder="e.g. booth9@ucc-csd.edu.ph"
                      value={exhibitorEmail}
                      onChange={(e) => setExhibitorEmail(e.target.value)}
                      className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:outline-none focus:border-neutral-900 text-neutral-900 placeholder:text-neutral-500 min-h-[44px]"
                    />
                    {leadEmail && exhibitorEmail.trim().toLowerCase() !== leadEmail.toLowerCase() && (
                      <p role="status" className="text-sm text-neutral-700">
                        {exhibitorEmail.trim()
                          ? "Saving adds a second account with this email. To correct the current one, use Change email under Booth accounts."
                          : "The current account stays. To correct its email, use Change email under Booth accounts."}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-sm font-semibold text-neutral-900" htmlFor="booth-lead-input">
                      Lead Name
                    </label>
                    <input
                      id="booth-lead-input"
                      name="exhibitorName"
                      type="text"
                      placeholder="e.g. CS-09 Booth Lead"
                      maxLength={100}
                      value={exhibitorName}
                      onChange={(e) => setExhibitorName(e.target.value)}
                      className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:outline-none focus:border-neutral-900 text-neutral-900 placeholder:text-neutral-500 min-h-[44px]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-sm font-semibold text-neutral-900" htmlFor="booth-pwd-input">
                      Password (Optional)
                    </label>
                    <input
                      id="booth-pwd-input"
                      name="exhibitorPassword"
                      type="password"
                      minLength={6}
                      maxLength={100}
                      placeholder={editingBooth ? "Leave blank to keep the current password" : "Leave blank to generate one"}
                      value={exhibitorPassword}
                      onChange={(e) => setExhibitorPassword(e.target.value)}
                      className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:outline-none focus:border-neutral-900 text-neutral-900 placeholder:text-neutral-500 min-h-[44px]"
                    />
                  </div>
                </div>
                </div>
              </details>

              {editingBooth && (
                <BoothMembers
                  boothId={editingBooth.id}
                  boothCode={editingBooth.code}
                  onRemoved={fetchBooths}
                  onEmailChanged={({ email, isLead }) => {
                    // Saving this form with the old lead email would add it back as a second account
                    if (isLead) {
                      setLeadEmail(email);
                      setExhibitorEmail(email);
                    }
                    fetchBooths();
                  }}
                />
              )}

              {/* Modal Footer */}
              <div className="flex flex-col-reverse gap-2 border-t border-neutral-200 pt-3 sm:flex-row sm:justify-end">
                <button type="button" onClick={handleCloseModal} className={staffButton.secondary}>
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting || isUploadingLogo} className={staffButton.primary}>
                  <Check aria-hidden="true" />
                  <span>{editingBooth ? "Save booth" : "Add booth"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </Panel>
  );
}
