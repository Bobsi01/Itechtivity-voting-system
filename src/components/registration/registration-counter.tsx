"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { UserCheck, QrCode, Plus, Trash2, CheckCircle2, ArrowRight, History, RefreshCw, Camera, ImageUp, X, Eye, FileText, Layers, Search, AlertTriangle, ChevronDown } from "lucide-react";
import { QrScanner } from "@/components/ui/qr-scanner";
import { decodeQrImage } from "@/lib/scanner/decode-image";
import { toast } from "sonner";
import { SearchableProgramPicker, type ProgramOption } from "@/components/ui/searchable-program-picker";
import { SimpleSelect, type SimpleSelectOption } from "@/components/ui/simple-select";
import { formatBuyerType, formatProgramYearSection } from "@/lib/utils/format";
import {
  subscribeToRegistrationEvents,
  subscribeToSystemConfigEvents,
  createResilientPoller,
  createEventDeduplicator,
} from "@/lib/appwrite/client";

const YEAR_LEVEL_OPTIONS: SimpleSelectOption[] = [
  { value: "1", label: "Year 1" },
  { value: "2", label: "Year 2" },
  { value: "3", label: "Year 3" },
  { value: "4", label: "Year 4" },
  { value: "5", label: "Year 5" },
];

const SECTION_OPTIONS: SimpleSelectOption[] = [
  { value: "A", label: "Section A" },
  { value: "B", label: "Section B" },
  { value: "C", label: "Section C" },
  { value: "D", label: "Section D" },
  { value: "E", label: "Section E" },
];

interface RecentTxItem {
  id: string;
  buyerName: string;
  buyerType: string;
  studentNumber: string | null;
  program: string | null;
  yearAndSection: string | null;
  affiliation: string | null;
  quantityBought: number;
  createdAt: string;
  cards?: Array<{ cardSerial: string }>;
}

export function RegistrationCounter() {

  const [isRegistrationOpen, setIsRegistrationOpen] = useState<boolean>(true);
  const [selectedTxDetails, setSelectedTxDetails] = useState<RecentTxItem | null>(null);
  const [buyerType, setBuyerType] = useState<"CSD_STUDENT" | "NON_CSD_STUDENT" | "VISITOR" | "ALUMNI">("CSD_STUDENT");
  const [buyerName, setBuyerName] = useState<string>("");
  const [studentNumber, setStudentNumber] = useState<string>("");
  const [program, setProgram] = useState<string>("BSCS");
  const [yearLevel, setYearLevel] = useState<string>("1");
  const [section, setSection] = useState<string>("A");
  const [affiliation, setAffiliation] = useState<string>("");
  const [contactInfo, setContactInfo] = useState<string>("");

  const [programsList, setProgramsList] = useState<ProgramOption[]>([
    { code: "BSCS", name: "BS in Computer Science", label: "BSCS - BS in Computer Science" },
    { code: "BSIT", name: "BS in Information Technology", label: "BSIT - BS in Information Technology" },
    { code: "BSIS", name: "BS in Information Systems", label: "BSIS - BS in Information Systems" },
    { code: "BSEMC", name: "BS in Entertainment and Multimedia Computing", label: "BSEMC - BS in Entertainment and Multimedia Computing" },
  ]);
  const [isLoadingPrograms, setIsLoadingPrograms] = useState<boolean>(false);

  const [cardSerials, setCardSerials] = useState<string[]>([]);
  const [serialInput, setSerialInput] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [recentTransactions, setRecentTransactions] = useState<RecentTxItem[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);

  // Cashier Financials & Shift Ledger
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "GCASH" | "COMPLIMENTARY">("CASH");
  const [cashTendered, setCashTendered] = useState<string>("");
  const [shiftCardsSold, setShiftCardsSold] = useState<number>(0);
  const [shiftCashCollected, setShiftCashCollected] = useState<number>(0);
  const [venueCardsBound, setVenueCardsBound] = useState<number>(0);
  const CARD_PRICE = 50;
  const deduplicatorRef = useRef(createEventDeduplicator(500, 60000));

  // Sequential Batch Range Queueing State
  const [showRangeQueue, setShowRangeQueue] = useState<boolean>(false);
  const [rangeStart, setRangeStart] = useState<string>("");
  const [rangeEnd, setRangeEnd] = useState<string>("");

  // History Search Query State
  const [historySearchQuery, setHistorySearchQuery] = useState<string>("");
  const historySearchQueryRef = useRef<string>("");
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);

  useEffect(() => {

    historySearchQueryRef.current = historySearchQuery;
  }, [historySearchQuery]);

  // Camera Scanner State for Registration Master QR
  const [isCameraOpen, setIsCameraOpen] = useState<boolean>(false);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const queuedSerialsRef = useRef<string[]>([]);
  const pendingBindRef = useRef<{ body: string; key: string } | null>(null);
  const isBindingRef = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);
  const regFileInputRef = useRef<HTMLInputElement | null>(null);
  const lastScannedSerialRef = useRef<string>("");

  const [lastReceipt, setLastReceipt] = useState<{
    buyerName: string;
    classFormat: string | null;
    cardsCount: number;
    stubsCount: number;
    transactionId: string;
    amountPaid: number;
  } | null>(null);

  const isFetchingHistoryRef = useRef<boolean>(false);
  const isFetchingProgramsRef = useRef<boolean>(false);

  const fetchRecentHistory = useCallback(async (searchQuery?: string) => {

    if (!searchQuery && isFetchingHistoryRef.current) return;
    isFetchingHistoryRef.current = true;
    setIsLoadingHistory(true);
    try {
      const q = typeof searchQuery === "string" ? searchQuery : historySearchQueryRef.current;
      const url = q ? `/api/registration/bind?q=${encodeURIComponent(q)}` : "/api/registration/bind";
      const res = await fetch(url);
      const data = await res.json();
      if (res.ok && data.success) {
        if (typeof data.isRegistrationOpen === "boolean") {
          setIsRegistrationOpen(data.isRegistrationOpen);
        }
        if (Array.isArray(data.transactions)) {
          setRecentTransactions((prev) => {
            const txMap = new Map<string, RecentTxItem>();
            for (const tx of prev) {
              txMap.set(tx.id, tx);
            }
            for (const tx of data.transactions) {
              txMap.set(tx.id, tx);
            }
            return Array.from(txMap.values()).sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
          });
        }
      }
    } catch (err) {
      console.warn("Failed to load recent registration history:", err);
    } finally {
      isFetchingHistoryRef.current = false;
      setIsLoadingHistory(false);
    }
  }, []);

  useEffect(() => {

    if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
      setIsHistoryOpen(true);
    }

    async function loadPrograms() {

      if (isFetchingProgramsRef.current) return;
      isFetchingProgramsRef.current = true;
      setIsLoadingPrograms(true);
      try {
        const res = await fetch("/api/programs");
        const data = await res.json();
        if (data.success && Array.isArray(data.programs) && data.programs.length > 0) {
          setProgramsList(data.programs);
        }
      } catch (err) {
        console.warn("Failed to load programs list, using defaults:", err);
      } finally {
        isFetchingProgramsRef.current = false;
        setIsLoadingPrograms(false);
      }
    }

    void loadPrograms();
    void fetchRecentHistory("");

    const poller = createResilientPoller(() => fetchRecentHistory(), {
      initialIntervalMs: 10000,
      maxIntervalMs: 30000,
      backoffFactor: 1.5,
    });

    const unsubscribe = subscribeToRegistrationEvents((payload) => {
      if (!deduplicatorRef.current.shouldProcess(payload.transactionId)) {
        return;
      }

      setVenueCardsBound((prev) => prev + payload.quantity);
      toast.info(`Registration Sync: ${payload.quantity} card(s) bound by ${payload.processedByRole}`);
      void fetchRecentHistory();
      poller.reset();
    });

    const unsubscribeConfig = subscribeToSystemConfigEvents((event) => {
      if (typeof event.isRegistrationOpen === "boolean") {
        setIsRegistrationOpen(event.isRegistrationOpen);
        if (!event.isRegistrationOpen) {
          setIsCameraOpen(false);
          toast.error("Registration Paused: Sales temporarily closed by administrator");
        } else {
          toast.info("Registration Resumed: Sales active");
        }
      }
    });

    poller.start();

    return () => {
      unsubscribe();
      unsubscribeConfig();
      poller.stop();
    };
  }, [fetchRecentHistory]);

  const normalizeAndQueueSerial = (rawValue: string): boolean => {

    // Extract card serial even if user accidentally scanned a stub QR (B27-B01-0001-S1:1:sig)
    const beforeColon = rawValue.trim().split(":")[0] || "";
    const trimmed = rawValue
      .trim()
      .toUpperCase()
      .replace(/^(#|MASTER:|M-)/i, "")
      .replace(/-S[1-6](\|.*|:.*)?$/i, "")
      .trim() || beforeColon.toUpperCase();

    if (!trimmed) return false;

    if (queuedSerialsRef.current.includes(trimmed)) {
      if (lastScannedSerialRef.current !== trimmed) toast.info(`Card ${trimmed} is already queued.`);
      lastScannedSerialRef.current = trimmed;
      return false;
    }
    queuedSerialsRef.current = [...queuedSerialsRef.current, trimmed];
    setCardSerials(queuedSerialsRef.current);
    toast.success(`Queued Card: ${trimmed}`);
    lastScannedSerialRef.current = trimmed;
    return true;
  };

  const handleAddSerial = (e?: React.FormEvent) => {

    if (e) e.preventDefault();
    if (!serialInput.trim()) return;
    normalizeAndQueueSerial(serialInput);
    setSerialInput("");
  };

  const handleQueueRange = () => {

    const start = rangeStart.trim().toUpperCase();
    const end = rangeEnd.trim().toUpperCase();

    const startMatch = start.match(/^(B27-B\d{2}-)(\d+)$/i);
    const endMatch = end.match(/^(B27-B\d{2}-)(\d+)$/i);

    if (!startMatch || !endMatch) {
      toast.error("Range must be in format B27-B01-0001");
      return;
    }

    if (startMatch[1] !== endMatch[1]) {
      toast.error("Batch prefix must match between start and end");
      return;
    }

    const prefix = startMatch[1];
    const startNum = parseInt(startMatch[2], 10);
    const endNum = parseInt(endMatch[2], 10);

    if (endNum < startNum) {
      toast.error("End serial must be greater than or equal to start serial");
      return;
    }

    if (endNum - startNum + 1 > 100) {
      toast.error("Maximum 100 cards can be queued in a single range");
      return;
    }

    const padLen = startMatch[2].length;
    let addedCount = 0;
    const newQueue = [...queuedSerialsRef.current];

    for (let n = startNum; n <= endNum; n++) {
      const serial = `${prefix}${n.toString().padStart(padLen, "0")}`;
      if (!newQueue.includes(serial)) {
        newQueue.push(serial);
        addedCount++;
      }
    }

    queuedSerialsRef.current = newQueue;
    setCardSerials(newQueue);
    toast.success(`Queued ${addedCount} card(s) from range`);
    setRangeStart("");
    setRangeEnd("");
    setShowRangeQueue(false);
  };

  const stopRegistrationCamera = () => {

    setIsCameraOpen(false);
  };

  const startRegistrationCamera = () => {

    setCameraError(null);
    setIsCameraOpen(true);
  };

  const handleScanRegistrationImage = async (e: React.ChangeEvent<HTMLInputElement>) => {

    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);

    try {
      const decodedText = await decodeQrImage(file);
      normalizeAndQueueSerial(decodedText);
    } catch (err) {
      console.warn("Failed to decode Master QR from image:", err);
      const message = err instanceof Error ? err.message : "Image could not be read. Use manual entry.";
      setCameraError(message);
      toast.error(message);
    } finally {
      if (regFileInputRef.current) {
        regFileInputRef.current.value = "";
      }
    }
  };

  const handleRemoveSerial = (index: number) => {

    queuedSerialsRef.current = queuedSerialsRef.current.filter((_, i) => i !== index);
    setCardSerials(queuedSerialsRef.current);
    lastScannedSerialRef.current = "";
  };

  const handleBindCards = async (e: React.FormEvent) => {

    e.preventDefault();
    if (isBindingRef.current) return;
    setFormError(null);
    setLastReceipt(null);

    if (!isRegistrationOpen) {
      toast.error("Registration is currently paused by administrators.");
      return;
    }

    if (buyerName.trim().length < 2) {
      setFormError("Enter the purchaser’s full name (at least two characters).");
      return;
    }

    if (cardSerials.length === 0) {
      toast.error("Please add at least 1 card serial to bind");
      return;
    }

    isBindingRef.current = true;
    setIsSubmitting(true);
    const toastId = toast.loading(`Binding and activating ${cardSerials.length} card(s)...`);

    const isStudent = buyerType === "CSD_STUDENT" || buyerType === "NON_CSD_STUDENT";
    const formattedYearAndSection = isStudent ? `${yearLevel} ${section}` : undefined;
    const formattedClassString = isStudent ? formatProgramYearSection(program, `${yearLevel} ${section}`) : null;
    const body = JSON.stringify({
      buyerType, paymentMethod, buyerName: buyerName.trim(),
      studentNumber: isStudent ? studentNumber.trim() || undefined : undefined,
      program: isStudent ? program.trim() || undefined : undefined,
      yearAndSection: formattedYearAndSection,
      affiliation: buyerType === "VISITOR" ? affiliation.trim() || undefined : undefined,
      contactInfo: contactInfo.trim() || undefined,
      cardSerials,
    });
    const idempotencyKey = pendingBindRef.current?.body === body
      ? pendingBindRef.current.key
      : typeof window !== "undefined" && window.crypto?.randomUUID
        ? window.crypto.randomUUID()
        : `reg-${Date.now()}`;
    pendingBindRef.current = { body, key: idempotencyKey };

    try {
      const res = await fetch("/api/registration/bind", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body,
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        if (res.status < 500 && res.status !== 429) pendingBindRef.current = null;
        const message = typeof data.error === "string" ? data.error.replace(/^[A-Z_]+:\s*/, "") : "Card binding failed. Please retry.";
        setFormError(message);
        toast.error(message, { id: toastId });
        setIsSubmitting(false);
        return;
      }

      toast.success(
        `Successfully activated ${data.cardsActivatedCount} card(s) and ${data.stubsActivatedCount} voting stubs!`,
        { id: toastId }
      );
      pendingBindRef.current = null;

      if (data.transactionId) {
        deduplicatorRef.current.add(data.transactionId);
      }
      const cost = paymentMethod === "COMPLIMENTARY" ? 0 : cardSerials.length * CARD_PRICE;
      setShiftCardsSold((prev) => prev + cardSerials.length);
      setShiftCashCollected((prev) => prev + cost);
      setVenueCardsBound((prev) => prev + data.cardsActivatedCount);

      setLastReceipt({
        buyerName,
        classFormat: formattedClassString,
        cardsCount: data.cardsActivatedCount,
        stubsCount: data.stubsActivatedCount,
        transactionId: data.transactionId,
        amountPaid: cost,
      });

      // Clear form for next purchaser
      queuedSerialsRef.current = [];
      lastScannedSerialRef.current = "";
      setCardSerials([]);
      setAffiliation("");
      setBuyerName("");
      setStudentNumber("");
      setContactInfo("");
      setCashTendered("");
      fetchRecentHistory();
    } catch (err) {
      setFormError("Connection lost. Your entry is preserved. Retry to check whether the card was activated.");
      toast.error("Network error during card registration", { id: toastId });
    } finally {
      isBindingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const queuedCards = cardSerials;

  return (
    <div className={`space-y-6 ${cardSerials.length > 0 ? "pb-24 lg:pb-0" : ""}`}>
      {/* Registration Paused Alert Banner */}
      {!isRegistrationOpen && (
        <div
          role="alert"
          aria-live="assertive"
          className="border-2 border-neutral-900 bg-white p-4 mb-4 text-center rounded-lg space-y-1"
        >
          <div className="flex items-center justify-center gap-2">
            <AlertTriangle className="w-5 h-5 text-neutral-900 flex-shrink-0" />
            <h2 className="font-bold text-sm uppercase tracking-wider text-neutral-900">
              Registration Paused
            </h2>
          </div>
          <p className="text-xs font-mono text-neutral-700">
            Point-of-sale card binding is currently paused by event administration. Cashier checkout is disabled.
          </p>
        </div>
      )}

      {/* Always-visible Compact Shift & Price Summary Bar */}
      <div className="border border-neutral-300 px-4 py-3 rounded-lg bg-white flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="font-mono font-bold border border-neutral-900 px-2 py-0.5 rounded text-neutral-900">
            {isRegistrationOpen ? "Desk Active" : "Desk Paused"}
          </span>
          <span className="text-neutral-700">
            Card Price: <strong className="font-mono text-neutral-900">₱{CARD_PRICE}</strong>
          </span>
          <span className="text-neutral-700">
            Shift Sold: <strong className="font-mono text-neutral-900 select-text">{shiftCardsSold}</strong>
          </span>
          <span className="text-neutral-700">
            Shift Cash: <strong className="font-mono text-neutral-900 select-text">₱{shiftCashCollected.toLocaleString()}</strong>
          </span>
          <span className="text-neutral-700">
            Venue Total: <strong className="font-mono text-neutral-900 select-text">{venueCardsBound}</strong>
          </span>
        </div>
      </div>

      {/* 2-Column Responsive Layout for Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Column 1: Purchaser Intake & Card Binding */}
        <div className="space-y-6">
          {/* Step 1: Attendee Details */}
          <div className="border border-neutral-300 p-5 rounded-lg space-y-4 bg-white">
          <div className="flex items-center gap-2.5 border-b border-neutral-200 pb-3">
          <UserCheck className="w-5 h-5 text-neutral-800 flex-shrink-0" strokeWidth={1.75} />
          <div>
            <h2 className="text-base font-semibold tracking-tight text-neutral-900">
              1. Attendee Details
            </h2>
            <p className="text-xs text-neutral-600">
              Select attendee type and enter their name before activating cards.
            </p>
          </div>
        </div>

        {/* Buyer Type Tabs */}
        <div className="space-y-1.5">
          <p id="attendee-category-label" className="text-xs font-semibold text-neutral-700 uppercase tracking-wider">
            Attendee Category
          </p>
          <div role="group" aria-labelledby="attendee-category-label" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { type: "CSD_STUDENT", label: "CSD Student" },
              { type: "NON_CSD_STUDENT", label: "Non-CSD Student" },
              { type: "VISITOR", label: "Guest / Visitor" },
              { type: "ALUMNI", label: "Alumni" },
            ].map((tab) => (
              <button
                key={tab.type}
                type="button"
                disabled={!isRegistrationOpen || isSubmitting}
                aria-pressed={buyerType === tab.type}
                onClick={() => { setBuyerType(tab.type as typeof buyerType); setAffiliation(""); setStudentNumber(""); setFormError(null); setLastReceipt(null); }}
                className={`p-2.5 border rounded text-xs transition-colors min-h-[44px] flex items-center justify-center font-medium disabled:opacity-50 ${
                  buyerType === tab.type
                    ? "border-neutral-900 font-bold"
                    : "border-neutral-300 hover:border-neutral-600 text-neutral-700"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Form Fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <div className="space-y-1 sm:col-span-2">
            <label className="text-xs font-semibold text-neutral-700 uppercase tracking-wider" htmlFor="registration-counter-field-1">
              Full Name *
            </label>
            <input id="registration-counter-field-1"
              name="buyerName"
              type="text"
              aria-label="Full name"
              disabled={!isRegistrationOpen || isSubmitting}
              value={buyerName}
              onChange={(e) => setBuyerName(e.target.value)}
              placeholder="e.g. Juan Dela Cruz"
              required
              className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] disabled:opacity-50"
            />
          </div>


          {(buyerType === "CSD_STUDENT" || buyerType === "NON_CSD_STUDENT") && (
            <>
              {/* Customized Searchable Program Picker Dropdown */}
              <div className={`space-y-1 sm:col-span-2 ${!isRegistrationOpen || isSubmitting ? "pointer-events-none opacity-50" : ""}`}>
                <p className="text-xs font-semibold text-neutral-700 uppercase tracking-wider">
                  Program / Degree (Searchable)
                </p>
                <SearchableProgramPicker
                  value={program}
                  onChange={setProgram}
                  options={programsList}
                  isLoading={isLoadingPrograms}
                />
              </div>

              {/* Year Level Dropdown (1 to 5, without search bar) */}
              <div className={`space-y-1 ${!isRegistrationOpen || isSubmitting ? "pointer-events-none opacity-50" : ""}`}>
                <p className="text-xs font-semibold text-neutral-700 uppercase tracking-wider">
                  Year Level
                </p>
                <SimpleSelect
                  value={yearLevel}
                  onChange={setYearLevel}
                  options={YEAR_LEVEL_OPTIONS}
                  placeholder="Select Year..."
                  ariaLabel="Year Level"
                />
              </div>

              {/* Section Dropdown (A to E, without search bar) */}
              <div className={`space-y-1 ${!isRegistrationOpen || isSubmitting ? "pointer-events-none opacity-50" : ""}`}>
                <p className="text-xs font-semibold text-neutral-700 uppercase tracking-wider">
                  Section
                </p>
                <SimpleSelect
                  value={section}
                  onChange={setSection}
                  options={SECTION_OPTIONS}
                  placeholder="Select Section..."
                  ariaLabel="Section"
                />
              </div>


            </>
          )}

          <details className="group sm:col-span-2 border-t border-neutral-200 pt-2">
            <summary className="min-h-11 flex items-center justify-between gap-2 cursor-pointer text-sm font-semibold text-neutral-900 list-none [&::-webkit-details-marker]:hidden touch-manipulation select-none">
              <span>
                {buyerType === "CSD_STUDENT" || buyerType === "NON_CSD_STUDENT"
                  ? "Optional contact and student details"
                  : "Optional contact details"}
              </span>
              <ChevronDown className="w-4 h-4 text-neutral-700 flex-shrink-0 transition-transform group-open:rotate-180" />
            </summary>
            <div className="mt-3 space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-neutral-700 uppercase tracking-wider" htmlFor="registration-counter-field-2">
                  Contact / Mobile / Email (Optional)
                </label>
                <input id="registration-counter-field-2"
                  name="contactInfo"
                  type="text"
                  aria-label="Contact or email"
                  disabled={!isRegistrationOpen || isSubmitting}
                  value={contactInfo}
                  onChange={(e) => setContactInfo(e.target.value)}
                  placeholder="e.g. 0917-000-0000 or email"
                  className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] disabled:opacity-50 placeholder:text-neutral-500"
                />
              </div>

              {(buyerType === "CSD_STUDENT" || buyerType === "NON_CSD_STUDENT") && (
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-neutral-700 uppercase tracking-wider" htmlFor="registration-counter-field-3">
                    Student Number (Optional)
                  </label>
                  <input id="registration-counter-field-3"
                    name="studentNumber"
                    type="text"
                    aria-label="Student number"
                    disabled={!isRegistrationOpen || isSubmitting}
                    value={studentNumber}
                    onChange={(e) => setStudentNumber(e.target.value)}
                    placeholder="e.g. 2023-12345"
                    className="w-full px-3 py-2 text-base font-mono border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] disabled:opacity-50 placeholder:text-neutral-500"
                  />
                </div>
              )}
            </div>
          </details>

          {buyerType === "VISITOR" && (
            <div className="space-y-1 sm:col-span-2">
              <label className="text-xs font-semibold text-neutral-700 uppercase tracking-wider" htmlFor="registration-counter-field-4">
                Affiliation / Organization
              </label>
              <input id="registration-counter-field-4"
                name="affiliation"
                type="text"
                aria-label="Affiliation or organization"
                disabled={!isRegistrationOpen || isSubmitting}
                value={affiliation}
                onChange={(e) => setAffiliation(e.target.value)}
                placeholder="e.g. Industry Partner or Guest"
                className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] disabled:opacity-50"
              />
            </div>
          )}
        </div>
      </div>

      {/* Step 2: Bingo Cards to Activate */}
      <div id="registration-card-entry" className="border border-neutral-300 p-5 rounded-lg space-y-4 bg-white scroll-mt-20">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-200 pb-3">
          <div className="flex items-center gap-2.5">
            <QrCode className="w-5 h-5 text-neutral-800 flex-shrink-0" strokeWidth={1.75} />
            <div>
              <h2 className="text-base font-semibold tracking-tight text-neutral-900">
                2. Bingo Cards to Activate
              </h2>
              <p className="text-xs text-neutral-600">
                Scan the Master QR code or type card serials below.
              </p>
            </div>
          </div>
          <span className="font-mono text-xs font-bold border border-neutral-300 px-2.5 py-1 rounded text-neutral-900 whitespace-nowrap">
            {cardSerials.length} {cardSerials.length === 1 ? "Card" : "Cards"} Queued
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!isRegistrationOpen || isSubmitting}
            onClick={() => {
              if (isCameraOpen) {
                stopRegistrationCamera();
              } else {
                startRegistrationCamera();
              }
            }}
            className={`px-4 py-2.5 rounded font-semibold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] min-h-[44px] disabled:opacity-50 touch-manipulation select-none ${
              isCameraOpen
                ? "border border-neutral-900 bg-white text-neutral-900 hover:bg-neutral-900 hover:text-white"
                : "border-2 border-neutral-900 bg-neutral-900 text-white hover:bg-neutral-800"
            }`}
          >
            {isCameraOpen ? (
              <>
                <X className="w-4 h-4" />
                <span>Close Camera</span>
              </>
            ) : (
              <>
                <Camera className="w-4 h-4" />
                <span>Scan Master QR</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!isRegistrationOpen || isSubmitting}
            onClick={() => regFileInputRef.current?.click()}
            className="px-4 py-2.5 border border-neutral-300 bg-white hover:border-neutral-900 rounded font-semibold text-sm text-neutral-900 flex items-center justify-center gap-2 transition-colors min-h-[44px] disabled:opacity-50 touch-manipulation select-none"
          >
            <ImageUp className="w-4 h-4" />
            <span>Scan QR Image</span>
          </button>
        </div>

        <input
          id="registration-qr-file-input"
          name="qrImageFile"
          ref={regFileInputRef}
          type="file"
          accept="image/*"
          onChange={handleScanRegistrationImage}
          className="hidden"
          aria-label="Upload Master QR Image"
        />

        {cameraError && <p role="alert" className="text-sm text-neutral-900">{cameraError}</p>}
        {isCameraOpen && (
          <QrScanner
            autoStart
            imageInput={false}
            onClose={() => setIsCameraOpen(false)}
            onDecode={(text) => { normalizeAndQueueSerial(text); }}
          />
        )}

        {/* Serial Input Field */}
        <div className="flex flex-wrap sm:flex-nowrap gap-2">
          <label htmlFor="registration-card-serial-input" className="sr-only">
            Card serial
          </label>
          <input
            id="registration-card-serial-input"
            name="cardSerial"
            type="text"
            aria-label="Card serial"
            disabled={!isRegistrationOpen || isSubmitting}
            value={serialInput}
            onChange={(e) => setSerialInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddSerial();
              }
            }}
            placeholder="e.g. B27-B01-0001"
            className="min-w-0 basis-full sm:basis-auto flex-1 px-3 py-2 text-base font-mono border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] disabled:opacity-50"
          />
          <button
            type="button"
            disabled={!isRegistrationOpen || isSubmitting || !serialInput.trim()}
            onClick={() => handleAddSerial()}
            className="px-4 py-2 border border-neutral-300 hover:border-neutral-900 rounded font-semibold text-xs flex items-center gap-1.5 transition-colors min-h-[44px] disabled:opacity-50 touch-manipulation select-none"
          >
            <Plus className="w-4 h-4" />
            <span>Add Card</span>
          </button>
          <button
            type="button"
            disabled={!isRegistrationOpen || isSubmitting}
            onClick={() => setShowRangeQueue(!showRangeQueue)}
            className="px-3 py-2 border border-neutral-300 hover:border-neutral-900 rounded font-semibold text-xs flex items-center gap-1.5 transition-colors min-h-[44px] disabled:opacity-50 touch-manipulation select-none"
          >
            <Layers className="w-4 h-4 text-neutral-700" />
            <span>{showRangeQueue ? "Cancel Range" : "Batch Range"}</span>
          </button>
        </div>

        {/* Range Queueing Box */}
        {showRangeQueue && (
          <div className="border border-neutral-300 p-3 rounded-lg bg-white space-y-2 text-xs">
            <span className="font-bold text-neutral-900 font-mono uppercase">Queue Sequential Card Range</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label htmlFor="range-start-serial" className="block text-neutral-600 font-mono mb-1">Start Serial</label>
                <input
                  id="range-start-serial"
                  name="rangeStart"
                  type="text"
                  disabled={!isRegistrationOpen || isSubmitting}
                  value={rangeStart}
                  onChange={(e) => setRangeStart(e.target.value)}
                  placeholder="e.g. B27-B01-0001"
                  className="w-full px-3 py-2 text-base font-mono border border-neutral-300 rounded min-h-[44px] disabled:opacity-50"
                />
              </div>
              <div>
                <label htmlFor="range-end-serial" className="block text-neutral-600 font-mono mb-1">End Serial</label>
                <input
                  id="range-end-serial"
                  name="rangeEnd"
                  type="text"
                  disabled={!isRegistrationOpen || isSubmitting}
                  value={rangeEnd}
                  onChange={(e) => setRangeEnd(e.target.value)}
                  placeholder="e.g. B27-B01-0020"
                  className="w-full px-3 py-2 text-base font-mono border border-neutral-300 rounded min-h-[44px] disabled:opacity-50"
                />
              </div>
            </div>
            <button
              type="button"
              disabled={!isRegistrationOpen || isSubmitting}
              onClick={handleQueueRange}
              className="w-full py-2 border border-neutral-900 hover:border-neutral-700 rounded text-xs font-bold text-neutral-900 transition-colors min-h-[44px] flex items-center justify-center gap-1.5 disabled:opacity-50 touch-manipulation select-none"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Queue Cards in Range</span>
            </button>
          </div>
        )}

        {/* Queued Serials List */}
        {cardSerials.length > 0 && (
          <div className="border border-neutral-200 rounded divide-y divide-neutral-200 max-h-48 overflow-y-auto">
            {cardSerials.map((serial, index) => (
              <div key={serial} className="px-3 py-2 flex items-center justify-between text-xs font-mono">
                <span className="text-neutral-900 select-text">
                  Card #{index + 1}: <strong className="font-bold">{serial}</strong>
                </span>
                <button
                  type="button"
                  disabled={!isRegistrationOpen || isSubmitting}
                  onClick={() => handleRemoveSerial(index)}
                  className="min-h-[44px] min-w-[44px] p-2 flex items-center justify-center border border-transparent hover:border-neutral-300 hover:text-neutral-900 rounded transition-colors disabled:opacity-50 touch-manipulation select-none"
                  aria-label={`Remove card ${serial}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Payment & Cashier Calculation Box */}
        {cardSerials.length > 0 && (
          <div className="border border-neutral-300 p-4 rounded-lg bg-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-2">
              <span className="text-xs font-bold uppercase tracking-wider text-neutral-900">
                Payment & Fee Settlement
              </span>
              <span className="font-mono text-xs text-neutral-700">
                {cardSerials.length} card(s) × ₱{CARD_PRICE}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <p id="payment-method-label" className="block text-neutral-600 font-mono mb-1">Payment Method</p>
                <div role="group" aria-labelledby="payment-method-label" className="grid grid-cols-3 gap-2">
                  {(["CASH", "GCASH", "COMPLIMENTARY"] as const).map((method) => (
                    <button
                      key={method}
                      type="button"
                      disabled={!isRegistrationOpen || isSubmitting}
                      aria-pressed={paymentMethod === method}
                      onClick={() => setPaymentMethod(method)}
                      className={`py-2 px-2 border rounded font-mono text-xs min-h-[44px] flex items-center justify-center disabled:opacity-50 touch-manipulation select-none ${
                        paymentMethod === method
                          ? "border-neutral-900 font-bold text-neutral-900"
                          : "border-neutral-300 text-neutral-700"
                      }`}
                    >
                      {method === "COMPLIMENTARY" ? "Comp" : method}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p id="total-amount-due-label" className="block text-neutral-600 font-mono mb-1">Total Amount Due</p>
                <div aria-labelledby="total-amount-due-label" className="font-mono font-bold text-sm text-neutral-900 border border-neutral-300 px-3 py-2 rounded min-h-[44px] flex items-center">
                  ₱{paymentMethod === "COMPLIMENTARY" ? "0 (Free)" : (cardSerials.length * CARD_PRICE).toLocaleString()}
                </div>
              </div>

              <div>
                <label htmlFor="cash-tendered-input" className="block text-neutral-600 font-mono mb-1">Cash Tendered</label>
                <input
                  id="cash-tendered-input"
                  name="cashTendered"
                  type="text"
                  inputMode="decimal"
                  disabled={!isRegistrationOpen || isSubmitting}
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value.replace(/[^0-9.]/g, ""))}
                  placeholder="e.g. 500"
                  className="w-full px-3 py-2 font-mono text-base border border-neutral-300 rounded min-h-[44px] focus:outline-none focus:border-neutral-900 disabled:opacity-50"
                />
              </div>
            </div>

            {paymentMethod === "CASH" && Number(cashTendered) > 0 && (
              <div className="text-xs font-mono pt-1 text-neutral-800 flex justify-between border-t border-neutral-100">
                <span>Change to Return:</span>
                <strong className="text-neutral-900 select-text">
                  ₱{Math.max(0, Number(cashTendered) - cardSerials.length * CARD_PRICE).toLocaleString()}
                </strong>
              </div>
            )}
          </div>
        )}

        {formError && <p role="alert" className="text-sm font-medium text-neutral-900 break-words">{formError}</p>}
        {/* Primary Action Button */}
        <div>
          <button
            type="button"
            onClick={handleBindCards}
            disabled={!isRegistrationOpen || isSubmitting || queuedCards.length === 0}
            className="w-full py-3 px-4 border-2 border-neutral-900 bg-neutral-900 text-white hover:bg-neutral-800 font-semibold text-sm rounded transition-all active:scale-[0.98] disabled:opacity-40 min-h-[44px] flex items-center justify-center gap-2 touch-manipulation select-none"
          >
            {isRegistrationOpen
              ? (isSubmitting
                ? "Activating Cards..."
                : `Activate ${cardSerials.length} ${cardSerials.length === 1 ? "Card" : "Cards"}`)
              : "Registration Paused by Admin"}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
      </div>

      {/* Column 2: Receipts & Activity Logs */}
      <div className="space-y-6">
        {/* Last Transaction Receipt Banner */}
        {lastReceipt && (
        <div className="border border-neutral-900 p-4 rounded-lg bg-white space-y-1">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-neutral-900" />
            <span className="text-xs font-bold uppercase tracking-wider text-neutral-900">
              Registration Receipt
            </span>
          </div>
          <p className="text-xs text-neutral-800">
            Handed over <strong className="font-bold">{lastReceipt.cardsCount} {lastReceipt.cardsCount === 1 ? "card" : "cards"}</strong> ({lastReceipt.stubsCount} voting stubs activated) to <strong>{lastReceipt.buyerName}</strong>
            {lastReceipt.classFormat && (
              <> (<strong className="font-mono font-bold select-text">{lastReceipt.classFormat}</strong>)</>
            )}.
          </p>
          <p className="text-xs font-mono tabular-nums text-neutral-700 select-text">
            Ref Tx: {lastReceipt.transactionId}
          </p>
        </div>
      )}

      <details
        open={isHistoryOpen}
        onToggle={(e) => setIsHistoryOpen(e.currentTarget.open)}
        className="group border border-neutral-300 rounded-lg bg-white"
      >
        <summary className="min-h-11 px-4 py-3 flex items-center justify-between gap-2 cursor-pointer text-base font-semibold tracking-tight text-neutral-900 list-none [&::-webkit-details-marker]:hidden touch-manipulation select-none">
          <span className="flex items-center gap-2">
            <History className="w-4 h-4 text-neutral-800" strokeWidth={1.75} />
            <span>Recent Registrations</span>
            <span className="font-mono text-xs font-normal border border-neutral-300 px-2 py-0.5 rounded text-neutral-700">
              {recentTransactions.length}
            </span>
          </span>
          <ChevronDown className="w-4 h-4 text-neutral-700 flex-shrink-0 transition-transform group-open:rotate-180" />
        </summary>
      {/* Recent Desk Registration Activity Logs */}
      <div className="border-t border-neutral-200 p-4 space-y-3">
        {(recentTransactions.length > 0 || historySearchQuery) && (
          <div className="flex gap-2">
            <input
              id="registration-activity-search"
              name="historySearchQuery"
              type="text"
              aria-label="Search registration transactions"
              value={historySearchQuery}
              onChange={(e) => setHistorySearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  fetchRecentHistory(historySearchQuery);
                }
              }}
              placeholder="Search name, ID, or serial..."
              className="min-w-0 flex-1 px-3 py-2 text-base font-mono placeholder:text-neutral-500 border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
            />
            <button
              type="button"
              onClick={() => fetchRecentHistory(historySearchQuery)}
              className="px-3.5 py-2 border border-neutral-300 hover:border-neutral-900 rounded font-semibold text-xs min-h-[44px] flex items-center gap-1.5 touch-manipulation select-none"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Search</span>
            </button>
            {historySearchQuery && (
              <button
                type="button"
                onClick={() => {
                  setHistorySearchQuery("");
                  fetchRecentHistory("");
                }}
                className="px-3 py-2 border border-neutral-900 bg-white text-neutral-900 hover:bg-neutral-900 hover:text-white active:bg-neutral-800 rounded text-xs min-h-[44px] flex items-center gap-1 touch-manipulation select-none transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        )}

        {recentTransactions.length === 0 ? (
          <p className="text-xs text-neutral-700 font-mono text-center py-3">
            {historySearchQuery ? "No registrations found matching your search." : "No registrations recorded yet."}
          </p>
        ) : (
          <div className="divide-y divide-neutral-200 overflow-x-auto max-h-[460px] overflow-y-auto">
            {recentTransactions.map((tx) => (
              <button
                key={tx.id}
                type="button"
                onClick={() => setSelectedTxDetails(tx)}
                className="w-full text-left py-2.5 px-2 -mx-2 rounded hover:bg-neutral-50 flex items-center justify-between gap-3 text-xs transition-colors min-h-[44px] touch-manipulation"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-neutral-900 truncate select-text">
                      {tx.buyerName}
                    </span>
                    {/* Standardized Format: BSCS 1 A */}
                    {tx.program && (
                      <span className="font-mono font-bold text-neutral-900 border border-neutral-300 px-2 py-0.5 rounded text-xs select-text">
                        {formatProgramYearSection(tx.program, tx.yearAndSection)}
                      </span>
                    )}
                    {tx.affiliation && (
                      <span className="font-mono text-xs text-neutral-700 border border-neutral-200 px-1.5 py-0.5 rounded select-text">
                        {tx.affiliation}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-mono tabular-nums text-neutral-700 mt-0.5 select-text">
                    ID: {tx.studentNumber || "N/A"} • Ref: {tx.id.slice(0, 8)} • {new Date(tx.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </p>
                </div>

                <div className="text-right flex-shrink-0 flex items-center gap-2">
                  <span className="font-mono tabular-nums font-bold text-neutral-900 text-xs border border-neutral-300 px-2 py-1 rounded select-text">
                    {tx.quantityBought} card{tx.quantityBought > 1 ? "s" : ""}
                  </span>
                  <Eye className="w-4 h-4 text-neutral-700 flex-shrink-0" aria-hidden="true" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
      </details>
      </div>
    </div>

    {/* Transaction Details & Receipt Modal */}
    {selectedTxDetails && (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="receipt-dialog-title"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
      >
        <div className="bg-white border border-neutral-300 rounded-lg max-w-lg w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4 shadow-xl">
          <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-neutral-800" />
              <h3 id="receipt-dialog-title" className="text-sm font-bold uppercase tracking-wider text-neutral-900">
                Registration Receipt & Serial Lookup
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setSelectedTxDetails(null)}
              className="p-1.5 border border-transparent hover:border-neutral-300 rounded text-neutral-700 min-h-[44px] min-w-[44px] flex items-center justify-center touch-manipulation select-none"
              aria-label="Close dialog"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3 text-xs font-mono">
            <div className="grid grid-cols-2 gap-2 border border-neutral-300 p-3 rounded bg-white">
              <div>
                <span className="text-neutral-700 block">Buyer Name:</span>
                <strong className="text-neutral-900 font-bold select-text">{selectedTxDetails.buyerName}</strong>
              </div>
              <div>
                <span className="text-neutral-700 block">Category:</span>
                <strong className="text-neutral-900 select-text">{formatBuyerType(selectedTxDetails.buyerType)}</strong>
              </div>
              <div>
                <span className="text-neutral-700 block">Student ID:</span>
                <strong className="text-neutral-900 tabular-nums select-text">{selectedTxDetails.studentNumber || "N/A"}</strong>
              </div>
              <div>
                <span className="text-neutral-700 block">Program & Section:</span>
                <strong className="text-neutral-900 select-text">
                  {selectedTxDetails.program
                    ? formatProgramYearSection(selectedTxDetails.program, selectedTxDetails.yearAndSection)
                    : selectedTxDetails.affiliation || "General Attendee"}
                </strong>
              </div>
            </div>

            <div className="border border-neutral-200 p-3 rounded space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span>Quantity Activated:</span>
                <strong className="font-bold tabular-nums text-neutral-900">{selectedTxDetails.quantityBought} Bingo Card(s)</strong>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span>Total Amount (₱50/card):</span>
                <strong className="font-bold tabular-nums text-neutral-900">₱{selectedTxDetails.quantityBought * 50}</strong>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span>Timestamp:</span>
                <span className="tabular-nums select-text">{new Date(selectedTxDetails.createdAt).toLocaleString()}</span>
              </div>
              <div className="flex justify-between items-start gap-2 text-xs">
                <span className="shrink-0">Transaction Ref:</span>
                <span className="select-text break-all text-right font-bold text-neutral-900">{selectedTxDetails.id}</span>
              </div>
            </div>

            {selectedTxDetails.cards && selectedTxDetails.cards.length > 0 && (
              <div className="space-y-1">
                <span className="text-neutral-600 block">Activated Card Serials:</span>
                <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto border border-neutral-200 p-2 rounded">
                  {selectedTxDetails.cards.map((c) => (
                    <span key={c.cardSerial} className="border border-neutral-300 px-2 py-0.5 rounded text-neutral-900 select-text">
                      {c.cardSerial}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-neutral-200">
            <button
              type="button"
              onClick={() => setSelectedTxDetails(null)}
              className="px-4 py-2 border-2 border-neutral-900 bg-neutral-900 text-white hover:bg-neutral-800 active:bg-black rounded text-xs font-bold uppercase tracking-wider transition-colors min-h-[44px] touch-manipulation select-none"
            >
              Close Receipt
            </button>
          </div>
        </div>
      </div>
    )}
      {/* Mobile Sticky Bottom Activation Bar when Cards are Queued */}
      {cardSerials.length > 0 && (
        <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t-2 border-neutral-900 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg">
          <div className="max-w-md mx-auto flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-mono font-bold text-neutral-900">
                {cardSerials.length} {cardSerials.length === 1 ? "Card" : "Cards"} Queued
              </p>
              <p className="text-xs font-mono text-neutral-700">
                Due: {paymentMethod === "COMPLIMENTARY" ? "Free" : `₱${(cardSerials.length * CARD_PRICE).toLocaleString()}`}
              </p>
            </div>
            <button
              type="button"
              onClick={handleBindCards}
              disabled={!isRegistrationOpen || isSubmitting || queuedCards.length === 0}
              className="min-h-[44px] px-4 py-2.5 border-2 border-neutral-900 bg-neutral-900 text-white hover:bg-neutral-800 rounded text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] disabled:opacity-40 touch-manipulation select-none whitespace-nowrap shrink-0"
            >
              <span>{isSubmitting ? "Activating..." : `Activate ${cardSerials.length}`}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
