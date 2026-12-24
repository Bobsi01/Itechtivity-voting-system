"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { UserCheck, QrCode, Plus, Trash2, CheckCircle2, ArrowRight, History, RefreshCw, Camera, ImageUp, X, Eye, FileText, Layers, Search, AlertTriangle, ChevronDown } from "lucide-react";
import { useModalFocus } from "@/lib/ui/use-modal-focus";
import { QrScanner } from "@/components/ui/qr-scanner";
import { decodeQrImage } from "@/lib/scanner/decode-image";
import { createRepeatGuard } from "@/lib/scanner/repeat-guard";
import { describeApiError, keepsRequestKey, needsSignIn } from "@/lib/http/api-error";
import { isSearchTooShort } from "@/lib/registration/history-search";
import { SignInAgain } from "@/components/staff/sign-in-again";
import { cleanSerial, parseCardSerial, serialsAfterSale } from "@/lib/registration/card-serial";
import {
  amountDue,
  CARD_PRICE_PESOS,
  cashShortfall,
  formatAmountPaid,
  formatPaymentMethod,
  PAYMENT_METHODS,
  type PaymentMethod,
  type SalesSummary,
} from "@/lib/registration/payment";
import { createLatestOnly } from "@/lib/ui/latest-only";
import { toast } from "sonner";
import { SearchableProgramPicker, type ProgramOption } from "@/components/ui/searchable-program-picker";
import { SimpleSelect, type SimpleSelectOption } from "@/components/ui/simple-select";
import { ActionMenu } from "@/components/ui/action-menu";
import { staffButton } from "@/components/staff/staff-ui";
import { formatBuyerType, formatProgramYearSection } from "@/lib/utils/format";
import {
  subscribeToRegistrationEvents,
  subscribeToSystemConfigEvents,
  createResilientPoller,
  createTrailingThrottle,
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
  paymentMethod: PaymentMethod | null;
  amountPaid: number | null;
  amountRefunded?: number;
  createdAt: string;
  cards?: Array<{ cardSerial: string }>;
}

function createRequestKey(): string {

  // randomUUID is missing on pages opened over plain http, such as a phone on the local network
  return window.crypto?.randomUUID?.() ?? `reg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface DeskSummary {
  today: SalesSummary;
  venueCardsSold: number;
}

export function RegistrationCounter() {

  const [isRegistrationOpen, setIsRegistrationOpen] = useState<boolean>(true);
  const isRegistrationOpenRef = useRef(isRegistrationOpen);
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

  const [historyError, setHistoryError] = useState<string | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [cashTendered, setCashTendered] = useState<string>("");
  // Totals come from saved sales, so a reload or a second device shows the same numbers.
  const [deskSummary, setDeskSummary] = useState<DeskSummary | null>(null);
  const deduplicatorRef = useRef(createEventDeduplicator(500, 60000));

  // Sequential Batch Range Queueing State
  const [showRangeQueue, setShowRangeQueue] = useState<boolean>(false);

  const receiptDialogRef = useRef<HTMLDivElement>(null);
  const closeReceipt = useCallback(() => setSelectedTxDetails(null), []);
  useModalFocus(selectedTxDetails !== null, receiptDialogRef, closeReceipt);

  // Opening the range panel from the menu moves focus to its first field.
  useEffect(() => {
    if (showRangeQueue) document.getElementById("range-start-serial")?.focus();
  }, [showRangeQueue]);
  const [rangeStart, setRangeStart] = useState<string>("");
  const [rangeEnd, setRangeEnd] = useState<string>("");

  // History Search Query State
  const [historySearchQuery, setHistorySearchQuery] = useState<string>("");
  const [submittedSearch, setSubmittedSearch] = useState<string>("");
  const submittedSearchRef = useRef<string>("");
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);
  const [showShortSearchNote, setShowShortSearchNote] = useState(false);

  // Camera Scanner State for Registration Master QR
  const [isCameraOpen, setIsCameraOpen] = useState<boolean>(false);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [entryCount, setEntryCount] = useState(0);
  const [isSignedOut, setIsSignedOut] = useState(false);
  const queuedSerialsRef = useRef<string[]>([]);
  const pendingBindRef = useRef<{ body: string; key: string } | null>(null);
  const isBindingRef = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);
  const regFileInputRef = useRef<HTMLInputElement | null>(null);
  const repeatGuardRef = useRef(createRepeatGuard());

  const [lastReceipt, setLastReceipt] = useState<{
    buyerName: string;
    classFormat: string | null;
    cardsCount: number;
    stubsCount: number;
    transactionId: string;
    paymentMethod: PaymentMethod;
    amountPaid: number;
  } | null>(null);

  // A message about the previous attempt no longer applies once the entry changes.
  useEffect(() => {

    setFormError(null);
  }, [cardSerials, buyerType, buyerName, studentNumber, program, yearLevel, section, affiliation, contactInfo, paymentMethod, cashTendered]);

  const historyRequestsRef = useRef(createLatestOnly());
  const summaryRequestsRef = useRef(createLatestOnly());
  const isFetchingProgramsRef = useRef<boolean>(false);

  // Without an argument this repeats the last submitted search, never half-typed text.
  const fetchRecentHistory = useCallback(async (searchQuery?: string) => {

    if (searchQuery !== undefined) {
      submittedSearchRef.current = searchQuery.trim();
      setSubmittedSearch(submittedSearchRef.current);
    }

    const ticket = historyRequestsRef.current.begin();
    try {
      const q = submittedSearchRef.current;
      const res = await fetch(q ? `/api/registration/bind?q=${encodeURIComponent(q)}` : "/api/registration/bind");
      const data = await res.json();
      if (!historyRequestsRef.current.isLatest(ticket)) return;

      if (res.ok && data.success) {
        setHistoryError(null);
        if (typeof data.isRegistrationOpen === "boolean") {
          setIsRegistrationOpen(data.isRegistrationOpen);
        }
        if (Array.isArray(data.transactions)) setRecentTransactions(data.transactions);
      } else {
        setHistoryError(describeApiError(res.status, data, "Could not load registrations. Try again.", res.headers.get("Retry-After")));
      }
    } catch (err) {
      console.warn("Failed to load recent registration history:", err);
      if (historyRequestsRef.current.isLatest(ticket)) {
        setHistoryError("Could not load registrations. Check your connection.");
      }
    }
  }, []);

  const fetchDeskSummary = useCallback(async () => {

    const ticket = summaryRequestsRef.current.begin();
    try {
      const res = await fetch("/api/registration/summary");
      const data = await res.json();
      if (res.ok && data.success && summaryRequestsRef.current.isLatest(ticket)) {
        setDeskSummary({ today: data.today, venueCardsSold: data.venueCardsSold });
      }
    } catch (err) {
      console.warn("Failed to load desk totals:", err);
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
    void fetchDeskSummary();

    // Every desk hears every sale; a rush of sales becomes one read of each every 3 s.
    const refreshSales = createTrailingThrottle(() => {
      void fetchRecentHistory();
      void fetchDeskSummary();
    }, 3000);

    const poller = createResilientPoller(() => fetchRecentHistory(), {
      initialIntervalMs: 10000,
      maxIntervalMs: 30000,
      backoffFactor: 1.5,
    });
    const summaryTimer = setInterval(() => void fetchDeskSummary(), 60000);

    const unsubscribe = subscribeToRegistrationEvents((payload) => {
      if (!deduplicatorRef.current.shouldProcess(payload.transactionId)) {
        return;
      }

      toast.info(`Registration Sync: ${payload.quantity} card(s) bound by ${payload.processedByRole}`);
      refreshSales.schedule();
      poller.reset();
    });

    const unsubscribeConfig = subscribeToSystemConfigEvents((event) => {
      // Every admin settings save sends this event, so only a real change is announced
      if (typeof event.isRegistrationOpen === "boolean" && event.isRegistrationOpen !== isRegistrationOpenRef.current) {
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
      refreshSales.cancel();
      clearInterval(summaryTimer);
    };
  }, [fetchRecentHistory, fetchDeskSummary]);

  useEffect(() => { isRegistrationOpenRef.current = isRegistrationOpen; }, [isRegistrationOpen]);

  // A new entry makes an earlier photo or camera error old news.
  const noteEntry = () => {

    setCameraError(null);
    setEntryCount((count) => count + 1);
  };

  const submitSearch = () => {

    const isTooShort = isSearchTooShort(historySearchQuery);
    setShowShortSearchNote(isTooShort);
    if (!isTooShort) void fetchRecentHistory(historySearchQuery);
  };

  const queueCard = (rawValue: string): boolean => {

    noteEntry();
    const serial = parseCardSerial(rawValue);
    if (!serial) {
      toast.error("That is not a card code. Scan the large QR on the card or type its serial.");
      return false;
    }
    if (queuedSerialsRef.current.includes(serial)) {
      toast.info(`Card ${serial} is already queued.`);
      return true;
    }

    queuedSerialsRef.current = [...queuedSerialsRef.current, serial];
    setCardSerials(queuedSerialsRef.current);
    toast.success(`Queued Card: ${serial}`);
    return true;
  };

  const handleCameraRead = (rawValue: string) => {

    // The camera reads a card many times while it is in view; only the first read may speak.
    if (repeatGuardRef.current.isRepeat(rawValue)) return;

    repeatGuardRef.current.settle(rawValue);
    queueCard(rawValue);
  };

  const handleAddSerial = (e?: React.FormEvent) => {

    if (e) e.preventDefault();
    if (!serialInput.trim()) return;
    // A refused serial stays in the field so it can be corrected
    if (queueCard(serialInput)) setSerialInput("");
  };

  const handleQueueRange = () => {

    noteEntry();
    const startMatch = cleanSerial(rangeStart).match(/^([A-Z0-9]+-[A-Z0-9]+-)(\d{4})$/);
    const endMatch = cleanSerial(rangeEnd).match(/^([A-Z0-9]+-[A-Z0-9]+-)(\d{4})$/);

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
      const decodedText = await decodeQrImage(
        file,
        "No QR code read. Take a photo of only the large centre QR, or type the card serial."
      );
      queueCard(decodedText);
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
  };

  const totalDue = amountDue(paymentMethod, cardSerials.length);
  const shortBy = cashShortfall(paymentMethod, cashTendered, totalDue);

  const handleBindCards = async (e: React.FormEvent) => {

    e.preventDefault();
    if (isBindingRef.current) return;
    setFormError(null);
    setLastReceipt(null);
    setIsSignedOut(false);
    noteEntry();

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
      : createRequestKey();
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
        if (!keepsRequestKey(res.status)) pendingBindRef.current = null;
        setIsSignedOut(needsSignIn(res.status, data));
        const message = describeApiError(res.status, data, "The cards were not activated. Check the entry, then try again.", res.headers.get("Retry-After"));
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

      setLastReceipt({
        buyerName,
        classFormat: formattedClassString,
        cardsCount: data.cardsActivatedCount,
        stubsCount: data.stubsActivatedCount,
        transactionId: data.transactionId,
        paymentMethod,
        amountPaid: totalDue,
      });

      // Clear form for next purchaser
      queuedSerialsRef.current = serialsAfterSale(queuedSerialsRef.current, cardSerials);
      setCardSerials(queuedSerialsRef.current);
      setAffiliation("");
      setBuyerName("");
      setStudentNumber("");
      setContactInfo("");
      setCashTendered("");
      setPaymentMethod("CASH");
      void fetchRecentHistory();
      void fetchDeskSummary();
    } catch (err) {
      setFormError("Connection lost. Your entry is preserved. Retry to check whether the card was activated.");
      toast.error("Network error during card registration", { id: toastId });
    } finally {
      isBindingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const queuedCards = cardSerials;

  // One reason both Activate buttons share, so the sticky phone bar never looks ready when it is not.
  const activateBlocker = !isRegistrationOpen
    ? "Registration is paused."
    : queuedCards.length === 0
      ? "Add at least one card to activate."
      : buyerName.trim().length < 2
        ? "Enter the buyer's name first."
        : shortBy > 0
          ? `Short by ₱${shortBy.toLocaleString()}.`
          : null;

  return (
    <div className={`space-y-6 ${cardSerials.length > 0 ? (isSignedOut ? "pb-44 lg:pb-0" : "pb-28 lg:pb-0") : ""}`}>
      {/* Registration Paused Alert Banner */}
      {!isRegistrationOpen && (
        <div
          role="alert"
          aria-live="assertive"
          className="border-2 border-neutral-900 bg-white p-4 mb-4 text-center rounded-lg space-y-1"
        >
          <div className="flex items-center justify-center gap-2">
            <AlertTriangle className="w-5 h-5 text-neutral-900 flex-shrink-0" />
            <h2 className="font-bold text-base text-neutral-900">
              Registration is paused
            </h2>
          </div>
          <p className="text-sm text-neutral-700">
            An admin paused card sales. Checkout works again once they reopen it.
          </p>
        </div>
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-md border border-neutral-300 bg-(--card) px-4 py-3 sm:grid-cols-3 xl:grid-cols-6">
        {[
          { label: "Desk", value: isRegistrationOpen ? "Open" : "Paused", mono: false },
          { label: "Card price", value: `₱${CARD_PRICE_PESOS}`, mono: true },
          { label: "Sold today, incl. voided", value: deskSummary ? String(deskSummary.today.cardsSold) : "...", mono: true },
          { label: "Cash today", value: deskSummary ? formatAmountPaid(deskSummary.today.cash) : "...", mono: true },
          { label: "GCash today", value: deskSummary ? formatAmountPaid(deskSummary.today.gcash) : "...", mono: true },
          { label: "Valid cards, all desks", value: deskSummary ? String(deskSummary.venueCardsSold) : "...", mono: true },
        ].map((stat) => (
          <div key={stat.label} className="min-w-0">
            <dt className="text-xs text-neutral-600">{stat.label}</dt>
            <dd className={`select-text text-base font-bold text-neutral-900 ${stat.mono ? "font-mono tabular-nums" : ""}`}>{stat.value}</dd>
          </div>
        ))}
      </dl>
      {deskSummary && deskSummary.today.refunded > 0 && (
        <p className="text-sm text-neutral-700">
          Cash and GCash are after {formatAmountPaid(deskSummary.today.refunded)} in refunds.
        </p>
      )}

      {/* 2-Column Responsive Layout for Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Column 1: Purchaser Intake & Card Binding */}
        <div className="space-y-6">
          {/* Step 1: Attendee Details */}
          <div className="border border-neutral-300 p-5 rounded-lg space-y-4 bg-white">
          <div className="flex items-center gap-2.5 border-b border-neutral-200 pb-3">
          <UserCheck className="w-5 h-5 text-neutral-800 flex-shrink-0" strokeWidth={1.75} />
          <div>
            <h2 className="font-(family-name:--font-display) text-lg font-extrabold leading-tight text-neutral-900">
              1. Buyer
            </h2>
            <p className="text-sm text-neutral-600">
              Who is buying the cards.
            </p>
          </div>
        </div>

        {/* Buyer Type Tabs */}
        <div className="space-y-1.5">
          <p id="attendee-category-label" className="text-sm font-semibold text-neutral-900">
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
                className={`p-2.5 border rounded text-sm transition-colors min-h-[44px] flex items-center justify-center font-medium disabled:opacity-50 ${
                  buyerType === tab.type
                    ? "border-neutral-900 bg-neutral-900 text-(--card) font-bold"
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
            <label className="text-sm font-semibold text-neutral-900" htmlFor="registration-counter-field-1">
              Full Name *
            </label>
            <input id="registration-counter-field-1"
              name="buyerName"
              type="text"
              aria-label="Full name"
              disabled={!isRegistrationOpen || isSubmitting}
              value={buyerName}
              onChange={(e) => setBuyerName(e.target.value)}
              maxLength={150}
              placeholder="e.g. Juan Dela Cruz"
              required
              className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] disabled:opacity-50"
            />
          </div>


          {(buyerType === "CSD_STUDENT" || buyerType === "NON_CSD_STUDENT") && (
            <>
              {/* Customized Searchable Program Picker Dropdown */}
              <div className={`space-y-1 sm:col-span-2 ${!isRegistrationOpen || isSubmitting ? "pointer-events-none opacity-50" : ""}`}>
                <p className="text-sm font-semibold text-neutral-900">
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
                <p className="text-sm font-semibold text-neutral-900">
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
                <p className="text-sm font-semibold text-neutral-900">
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
                <label className="text-sm font-semibold text-neutral-900" htmlFor="registration-counter-field-2">
                  Contact / Mobile / Email (Optional)
                </label>
                <input id="registration-counter-field-2"
                  name="contactInfo"
                  type="text"
                  aria-label="Contact or email"
                  disabled={!isRegistrationOpen || isSubmitting}
                  value={contactInfo}
                  onChange={(e) => setContactInfo(e.target.value)}
                  maxLength={200}
                  placeholder="e.g. 0917-000-0000 or email"
                  className="w-full px-3 py-2 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] disabled:opacity-50 placeholder:text-neutral-500"
                />
              </div>

              {(buyerType === "CSD_STUDENT" || buyerType === "NON_CSD_STUDENT") && (
                <div className="space-y-1">
                  <label className="text-sm font-semibold text-neutral-900" htmlFor="registration-counter-field-3">
                    Student Number (Optional)
                  </label>
                  <input id="registration-counter-field-3"
                    name="studentNumber"
                    type="text"
                    aria-label="Student number"
                    disabled={!isRegistrationOpen || isSubmitting}
                    value={studentNumber}
                    onChange={(e) => setStudentNumber(e.target.value)}
                    maxLength={64}
                    placeholder="e.g. 2023-12345"
                    className="w-full px-3 py-2 text-base font-mono border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] disabled:opacity-50 placeholder:text-neutral-500"
                  />
                </div>
              )}
            </div>
          </details>

          {buyerType === "VISITOR" && (
            <div className="space-y-1 sm:col-span-2">
              <label className="text-sm font-semibold text-neutral-900" htmlFor="registration-counter-field-4">
                Affiliation / Organization
              </label>
              <input id="registration-counter-field-4"
                name="affiliation"
                type="text"
                aria-label="Affiliation or organization"
                disabled={!isRegistrationOpen || isSubmitting}
                value={affiliation}
                onChange={(e) => setAffiliation(e.target.value)}
                maxLength={200}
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
              <h2 className="font-(family-name:--font-display) text-lg font-extrabold leading-tight text-neutral-900">
                2. Cards
              </h2>
              <p className="text-sm text-neutral-600">
                Scan each card&apos;s master QR, or type its serial.
              </p>
            </div>
          </div>
          <span className="font-mono text-xs font-bold border border-neutral-300 px-2.5 py-1 rounded text-neutral-900 whitespace-nowrap">
            {cardSerials.length} {cardSerials.length === 1 ? "card" : "cards"} queued
          </span>
        </div>

        <div className="flex gap-2">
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
            className={`${isCameraOpen ? staffButton.secondary : staffButton.ink} flex-1`}
          >
            {isCameraOpen ? <X aria-hidden="true" /> : <Camera aria-hidden="true" />}
            <span>{isCameraOpen ? "Close camera" : "Scan card QR"}</span>
          </button>
          <ActionMenu
            label="More ways to add"
            iconOnly
            groups={[
              {
                items: [
                  {
                    label: "Scan a photo of the QR",
                    icon: ImageUp,
                    disabled: !isRegistrationOpen || isSubmitting,
                    onSelect: () => regFileInputRef.current?.click(),
                  },
                  {
                    label: showRangeQueue ? "Hide card range" : "Add a range of cards",
                    hint: "Queue every serial from a first to a last card.",
                    icon: Layers,
                    disabled: !isRegistrationOpen || isSubmitting,
                    onSelect: () => setShowRangeQueue(!showRangeQueue),
                  },
                ],
              },
            ]}
          />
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
            hint="Point at the large centre QR."
            entryCount={entryCount}
            onClose={() => setIsCameraOpen(false)}
            onDecode={handleCameraRead}
          />
        )}

        {/* Serial Input Field */}
        <div className="flex gap-2">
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
            className="min-w-0 flex-1 px-3 py-2 text-base font-mono border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] disabled:opacity-50"
          />
          <button
            type="button"
            disabled={!isRegistrationOpen || isSubmitting || !serialInput.trim()}
            onClick={() => handleAddSerial()}
            className={staffButton.secondary}
          >
            <Plus aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>

        {/* Range Queueing Box */}
        {showRangeQueue && (
          <div className="border border-neutral-300 p-3 rounded-lg bg-white space-y-2 text-xs">
            <span className="text-sm font-semibold text-neutral-900">Card range</span>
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
              <span>Queue these cards</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowRangeQueue(false);
                document.getElementById("registration-card-serial-input")?.focus();
              }}
              className={`${staffButton.quiet} w-full`}
            >
              Cancel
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
              <span className="text-sm font-semibold text-neutral-900">
                Payment
              </span>
              <span className="font-mono text-xs text-neutral-700">
                {cardSerials.length} {cardSerials.length === 1 ? "card" : "cards"} × ₱{CARD_PRICE_PESOS}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <p id="payment-method-label" className="block text-neutral-600 font-mono mb-1">Payment Method</p>
                <div role="group" aria-labelledby="payment-method-label" className="grid grid-cols-3 gap-2">
                  {PAYMENT_METHODS.map((method) => (
                    <button
                      key={method}
                      type="button"
                      disabled={!isRegistrationOpen || isSubmitting}
                      aria-pressed={paymentMethod === method}
                      onClick={() => { setPaymentMethod(method); setCashTendered(""); }}
                      className={`py-2 px-2 border rounded font-mono text-xs min-h-[44px] flex items-center justify-center disabled:opacity-50 touch-manipulation select-none ${
                        paymentMethod === method
                          ? "border-neutral-900 font-bold text-neutral-900"
                          : "border-neutral-300 text-neutral-700"
                      }`}
                    >
                      {method === "COMPLIMENTARY" ? "Free" : formatPaymentMethod(method)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p id="total-amount-due-label" className="block text-neutral-600 font-mono mb-1">Total Amount Due</p>
                <div aria-labelledby="total-amount-due-label" className="font-mono font-bold text-sm text-neutral-900 border border-neutral-300 px-3 py-2 rounded min-h-[44px] flex items-center">
                  {formatAmountPaid(totalDue)}{paymentMethod === "COMPLIMENTARY" ? " (Free)" : ""}
                </div>
              </div>

              {paymentMethod === "CASH" && <div>
                <label htmlFor="cash-tendered-input" className="block text-neutral-600 font-mono mb-1">Cash Tendered</label>
                <input
                  id="cash-tendered-input"
                  name="cashTendered"
                  type="text"
                  inputMode="decimal"
                  disabled={!isRegistrationOpen || isSubmitting}
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value.replace(/[^0-9.]/g, ""))}
                  placeholder="Blank if exact"
                  className="w-full px-3 py-2 font-mono text-base border border-neutral-300 rounded min-h-[44px] focus:outline-none focus:border-neutral-900 disabled:opacity-50"
                />
              </div>}
            </div>

            {paymentMethod === "GCASH" && (
              <p className="text-sm text-neutral-800">Recorded only. Check the GCash payment yourself before activating.</p>
            )}

            {paymentMethod === "CASH" && Number(cashTendered) > 0 && shortBy === 0 && (
              <div className="text-xs font-mono pt-1 text-neutral-800 flex justify-between border-t border-neutral-100">
                <span>Change to Return:</span>
                <strong className="text-neutral-900 select-text">
                  {formatAmountPaid(Number(cashTendered) - totalDue)}
                </strong>
              </div>
            )}
          </div>
        )}

        {formError && <p role="alert" className="text-sm font-medium text-neutral-900 break-words">{formError}</p>}
        {isSignedOut && <SignInAgain nextStep="press Activate again" />}
        {isRegistrationOpen && activateBlocker && (
          <p className="text-sm text-neutral-700">{activateBlocker}</p>
        )}
        {/* Primary Action Button */}
        <div>
          <button
            type="button"
            onClick={handleBindCards}
            disabled={isSubmitting || activateBlocker !== null}
            className={`${staffButton.primary} min-h-13 w-full text-base ${cardSerials.length > 0 ? "max-lg:hidden" : ""} disabled:border-neutral-300 disabled:bg-neutral-100 disabled:text-neutral-800 disabled:opacity-100`}
          >
            {isRegistrationOpen
              ? (isSubmitting
                ? "Activating..."
                : `Activate ${cardSerials.length} ${cardSerials.length === 1 ? "card" : "cards"}`)
              : "Registration is paused"}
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
          <p className="text-xs text-neutral-800">
            {formatPaymentMethod(lastReceipt.paymentMethod)}: <strong className="font-mono tabular-nums">{formatAmountPaid(lastReceipt.amountPaid)}</strong>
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
        {(recentTransactions.length > 0 || historySearchQuery || submittedSearch) && (
          <div className="flex gap-2">
            <input
              id="registration-activity-search"
              name="historySearchQuery"
              type="text"
              aria-label="Search registration transactions"
              value={historySearchQuery}
              onChange={(e) => {
                setHistorySearchQuery(e.target.value);
                setShowShortSearchNote(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitSearch();
                }
              }}
              placeholder="Name, ID, or serial"
              className="min-w-0 flex-1 px-3 py-2 text-base font-mono placeholder:text-neutral-500 border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
            />
            <button
              type="button"
              onClick={submitSearch}
              className="px-3.5 py-2 border border-neutral-300 hover:border-neutral-900 rounded font-semibold text-xs min-h-[44px] flex items-center gap-1.5 touch-manipulation select-none"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Search</span>
            </button>
            {(historySearchQuery || submittedSearch) && (
              <button
                type="button"
                onClick={() => {
                  setHistorySearchQuery("");
                  setShowShortSearchNote(false);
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

        {historyError && <p role="alert" className="text-sm text-neutral-900">{historyError}</p>}
        {showShortSearchNote ? (
          <p role="status" className="text-sm text-neutral-700 text-center py-3">Type at least 2 characters to search.</p>
        ) : recentTransactions.length === 0 ? (
          <p role="status" className="text-xs text-neutral-700 font-mono text-center py-3">
            {historyError ? "" : submittedSearch ? "No registrations found matching your search." : "No registrations recorded yet."}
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
                  <span className="block font-bold text-sm text-neutral-900 break-words select-text">
                    {tx.buyerName}
                  </span>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 empty:hidden">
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
                    ID: {tx.studentNumber || "N/A"}, Ref: {tx.id.slice(0, 8)}, {new Date(tx.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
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
        ref={receiptDialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="receipt-dialog-title"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
      >
        <div className="bg-white border border-neutral-300 rounded-lg max-w-lg w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4 shadow-xl">
          <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-neutral-800" />
              <h3 id="receipt-dialog-title" className="font-(family-name:--font-display) text-lg font-extrabold leading-tight text-neutral-900">
                Receipt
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
              <div className="flex justify-between items-center gap-2 text-xs">
                <span>Quantity Activated:</span>{" "}
                <strong className="font-bold tabular-nums text-neutral-900">{selectedTxDetails.quantityBought} Bingo Card(s)</strong>
              </div>
              <div className="flex justify-between items-center gap-2 text-xs">
                <span>Payment Method:</span>{" "}
                <strong className="font-bold text-neutral-900">{formatPaymentMethod(selectedTxDetails.paymentMethod)}</strong>
              </div>
              <div className="flex justify-between items-center gap-2 text-xs">
                <span>Amount Paid:</span>{" "}
                <strong className="font-bold tabular-nums text-neutral-900">{formatAmountPaid(selectedTxDetails.amountPaid)}</strong>
              </div>
              {selectedTxDetails.amountRefunded ? (
                <div className="flex justify-between items-center gap-2 text-xs">
                  <span>Refunded:</span>{" "}
                  <strong className="font-bold tabular-nums text-neutral-900">{formatAmountPaid(selectedTxDetails.amountRefunded)}</strong>
                </div>
              ) : null}
              <div className="flex justify-between items-center gap-2 text-xs">
                <span>Timestamp:</span>{" "}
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
              Close receipt
            </button>
          </div>
        </div>
      </div>
    )}
      {/* Mobile Sticky Bottom Activation Bar when Cards are Queued */}
      {cardSerials.length > 0 && (
        <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t-2 border-neutral-900 bg-(--card) px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="max-w-md mx-auto flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-mono font-bold text-neutral-900">
                {cardSerials.length} {cardSerials.length === 1 ? "card" : "cards"} queued
              </p>
              <p className="text-xs font-mono text-neutral-700">
                Due: {paymentMethod === "COMPLIMENTARY" ? "Free" : formatAmountPaid(totalDue)}
              </p>
              {(activateBlocker || formError) && (
                <p role="status" className="text-xs text-neutral-800 break-words">{activateBlocker ?? formError}</p>
              )}
              {isSignedOut && (
                <a href="/login" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center text-sm font-bold text-neutral-900 underline">
                  Sign in, then come back
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={handleBindCards}
              disabled={isSubmitting || activateBlocker !== null}
              className={`${staffButton.primary} shrink-0 disabled:border-neutral-300 disabled:bg-neutral-100 disabled:text-neutral-800 disabled:opacity-100`}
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
