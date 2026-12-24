"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { CheckCircle2, AlertCircle, AlertTriangle, RefreshCw, ArrowRight, History, Search, Keyboard, Award } from "lucide-react";
import { staffButton } from "@/components/staff/staff-ui";
import { QrScanner } from "@/components/ui/qr-scanner";
import { toast } from "sonner";
import {
  subscribeToVoteEvents,
  subscribeToSystemConfigEvents,
  subscribeToCardStatusEvents,
  createResilientPoller,
  createTrailingThrottle,
  type TrailingThrottle,
} from "@/lib/appwrite/client";
import { applyVoteToTally, type ScopedBoothTally } from "@/lib/scanner/apply-vote-to-tally";
import { SimpleSelect, type SimpleSelectOption } from "@/components/ui/simple-select";
import { playAudioFeedback, triggerHaptic } from "@/lib/scanner/feedback";
import { createRepeatGuard } from "@/lib/scanner/repeat-guard";
import { keepsRequestKey } from "@/lib/http/api-error";
import { CAMERA_HOLD_MS, gateScan, type ScanSource } from "@/lib/scanner/scan-gate";
import { describeLostVote, describeVoteFailure, type VoteFailure } from "@/lib/scanner/vote-failure";
import { SignInAgain } from "@/components/staff/sign-in-again";
import { cleanSerial } from "@/lib/registration/card-serial";
import { BoothSticker } from "@/components/staff/booth-sticker";

type ScanResult =
  | { success: true; awardTitle: string; stubSerial: string }
  | ({ success: false } & VoteFailure);

function ScanResultCard({ result }: { result: ScanResult }) {

  return (
    <div className={`p-4 border-2 rounded-lg bg-white ${result.success ? "border-(--field)" : "border-neutral-900 border-dashed"}`}>
      <div className="flex items-start gap-3">
        {result.success ? (
          <CheckCircle2 className="w-5 h-5 text-(--field) flex-shrink-0 mt-0.5" />
        ) : (
          <AlertCircle className="w-5 h-5 text-neutral-800 flex-shrink-0 mt-0.5" />
        )}
        <div className="flex-1 min-w-0 space-y-1">
          <span className="block text-sm font-semibold text-neutral-700">
            {result.success ? "Vote recorded" : result.heading}
          </span>
          <p className="text-sm font-bold text-neutral-900">{result.success ? "Vote accepted." : result.message}</p>
          {result.success && (
            <p className="text-xs font-semibold text-neutral-800">Award: {result.awardTitle}</p>
          )}
          {result.stubSerial && (
            <p className="text-xs font-mono text-neutral-700 select-text break-words">Stub: #{result.stubSerial}</p>
          )}
          {!result.success && result.needsSignIn && <SignInAgain nextStep="send the stub again" />}
        </div>
      </div>
    </div>
  );
}

interface MobileScannerProps {
  /** Only a booth account records votes. An administrator sees the same tallies without the scanner. */
  canRecordVotes: boolean;
}

export function MobileScanner({ canRecordVotes }: MobileScannerProps) {

  const [boothData, setBoothData] = useState<ScopedBoothTally | null>(null);
  const [adminBoothOptions, setAdminBoothOptions] = useState<SimpleSelectOption[]>([]);
  const [selectedAdminBoothId, setSelectedAdminBoothId] = useState<string>("");
  const [activeTallyTab, setActiveTallyTab] = useState<"tally" | "history">("tally");
  const [scanSearchQuery, setScanSearchQuery] = useState("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [showManualInput, setShowManualInput] = useState<boolean>(false);

  // Opening manual entry from the scan menu moves focus to the stub field.
  useEffect(() => {
    if (showManualInput) document.getElementById("manual-stub-input")?.focus();
  }, [showManualInput]);
  const [manualInputText, setManualInputText] = useState<string>("");
  const [isVotingOpen, setIsVotingOpen] = useState<boolean>(true);
  const isVotingOpenRef = useRef(isVotingOpen);

  const [lastScanResult, setLastScanResult] = useState<ScanResult | null>(null);
  const [entryCount, setEntryCount] = useState(0);

  const [scanFlash, setScanFlash] = useState<"success" | "error" | null>(null);
  const isSendingRef = useRef<boolean>(false);
  const cameraHoldUntilRef = useRef(0);
  const repeatGuardRef = useRef(createRepeatGuard());
  const pendingScanRef = useRef<{ payload: string; boothId: string; key: string } | null>(null);
  const isFetchingTallyRef = useRef<boolean>(false);
  const reconcileTallyRef = useRef<TrailingThrottle | null>(null);

  const fetchBoothTally = useCallback(async (overrideBoothId?: string) => {

    if (isFetchingTallyRef.current) return;
    isFetchingTallyRef.current = true;
    try {
      const targetId = overrideBoothId ?? selectedAdminBoothId;
      const url = targetId ? `/api/booths?boothId=${encodeURIComponent(targetId)}` : "/api/booths";
      const res = await fetch(url);
      const data = await res.json();
      if (res.ok && data.success) {
        if (typeof data.isVotingOpen === "boolean") setIsVotingOpen(data.isVotingOpen);
        if (data.booth) {
          setBoothData(data.booth);
          if (!selectedAdminBoothId && data.scoped === false) {
            setSelectedAdminBoothId(data.booth.id);
          }
        }
        if (data.scoped === false && Array.isArray(data.booths)) {
          setAdminBoothOptions(
            data.booths.map((b: { id: string; code: string; projectTitle: string }) => ({
              value: b.id,
              label: `${b.code} - ${b.projectTitle}`,
            }))
          );
        }
      }
    } catch (err) {
      console.warn("Failed to fetch booth tally telemetry:", err);
    } finally {
      isFetchingTallyRef.current = false;
    }
  }, [selectedAdminBoothId]);

  useEffect(() => {

    fetchBoothTally();
  }, [fetchBoothTally]);

  useEffect(() => { isVotingOpenRef.current = isVotingOpen; }, [isVotingOpen]);

  useEffect(() => {

    const unsubscribeConfig = subscribeToSystemConfigEvents((payload) => {
      // Every admin settings save sends this event, so only a real change is announced
      if (payload.isVotingOpen === isVotingOpenRef.current) return;

      setIsVotingOpen(payload.isVotingOpen);
      if (!payload.isVotingOpen) {
        toast.error("Emergency Freeze: Voting paused by administrator");
      } else {
        toast.info("Voting Resumed: Scanner active");
      }
    });

    if (!boothData?.id) {
      return () => {
        unsubscribeConfig();
      };
    }

    // Realtime and the scanner's own accepted votes keep the tally current, so the fallback
    // poll only has to catch a dropped socket. Bursts of vote events for this booth collapse
    // into one refetch every 5 s instead of one per vote.
    const reconcile = createTrailingThrottle(() => fetchBoothTally(boothData.id), 5000);
    reconcileTallyRef.current = reconcile;

    const poller = createResilientPoller(() => fetchBoothTally(boothData.id), {
      initialIntervalMs: 60000,
      maxIntervalMs: 120000,
      backoffFactor: 1.5,
    });

    // The server sends only this booth's votes; the booth check stays in case a server ignores the filter.
    const unsubscribeVotes = subscribeToVoteEvents((payload) => {
      if (payload.boothId === boothData.id) {
        reconcile.schedule();
        poller.reset();
      }
    }, { boothId: boothData.id });

    // A voided or restored card changes this booth's count without sending a vote.
    const unsubscribeCardStatus = subscribeToCardStatusEvents(() => {
      reconcile.schedule();
      poller.reset();
    });

    poller.start();

    return () => {
      unsubscribeConfig();
      unsubscribeVotes();
      unsubscribeCardStatus();
      poller.stop();
      reconcile.cancel();
      if (reconcileTallyRef.current === reconcile) reconcileTallyRef.current = null;
    };
  }, [boothData?.id, fetchBoothTally]);

  const signalScan = (isAccepted: boolean) => {

    playAudioFeedback(isAccepted);
    triggerHaptic(isAccepted);
    setScanFlash(isAccepted ? "success" : "error");
    setTimeout(() => setScanFlash(null), 1200);
  };

  const handleImageError = () => {

    // The scanner shows why the photo failed; an older result beside it would be misread.
    setLastScanResult(null);
    signalScan(false);
  };

  const handleProcessScan = async (qrPayload: string, source: ScanSource) => {

    const trimmedPayload = qrPayload.trim();
    if (source === "camera" && repeatGuardRef.current.isRepeat(trimmedPayload)) return;

    if (!isVotingOpen) {
      toast.error("Voting is currently frozen. Cannot submit votes.");
      return;
    }
    if (!boothData) {
      if (source !== "camera") toast.error("The booth is still loading. Try again.");
      return;
    }
    const gate = gateScan(source, isSendingRef.current, cameraHoldUntilRef.current, Date.now());
    if (gate !== "send") {
      if (gate === "busy") toast.error("Still sending the last stub. Send this one again.");
      return;
    }
    isSendingRef.current = true;
    setIsSubmitting(true);
    setLastScanResult(null);
    setEntryCount((count) => count + 1);

    // Construct sanitized idempotency key (<booth_id>:<stub_serial_or_prefix>:<nonce>)
    const rawPart = trimmedPayload.split(/[.:]/)[0] || trimmedPayload;
    const stubSerialPart = rawPart.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "scan";
    const nonce =
      typeof window !== "undefined" && window.crypto?.randomUUID
        ? window.crypto.randomUUID().slice(0, 12)
        : Date.now().toString(36);
    const previousScan = pendingScanRef.current;
    const idempotencyKey = previousScan?.payload === trimmedPayload && previousScan.boothId === boothData.id
      ? previousScan.key
      : `${boothData.id}:${stubSerialPart}:${nonce}`;
    const submittedBoothId = boothData.id;
    pendingScanRef.current = { payload: trimmedPayload, boothId: submittedBoothId, key: idempotencyKey };

    try {
      const res = await fetch("/api/vote", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          qrPayload: trimmedPayload,
          boothId: boothData.id,
        }),
      });

      const data = await res.json();

      // A server error is not a final answer, so the camera may send the same stub again.
      if (res.status < 500) repeatGuardRef.current.settle(trimmedPayload);

      if (res.ok && data.success) {
        // Clear pending scan state so immediate same-stub re-scans use a fresh key and trigger duplicate detection
        pendingScanRef.current = null;
        signalScan(true);

        setLastScanResult({
          success: true,
          awardTitle: data.awardTitle,
          stubSerial: data.stubSerial,
        });
        // A code typed while this one was being sent stays in the field.
        setManualInputText((current) => (current.trim() === trimmedPayload ? "" : current));
        // Show the accepted vote at once from the response, then confirm against the server.
        if (typeof data.slotNumber === "number" && typeof data.totalVotesForAward === "number") {
          setBoothData((current) => current && current.id === submittedBoothId
            ? applyVoteToTally(current, {
                awardTitle: data.awardTitle,
                slotNumber: data.slotNumber,
                stubSerial: data.stubSerial,
                scannedAt: data.scannedAt,
                totalVotesForAward: data.totalVotesForAward,
              })
            : current);
        }
        if (reconcileTallyRef.current) {
          reconcileTallyRef.current.schedule();
        } else {
          void fetchBoothTally();
        }
      } else {
        if (!keepsRequestKey(res.status)) pendingScanRef.current = null;
        // A new sign-in may belong to another booth, so read which booth this page now records for.
        if (res.status === 403) void fetchBoothTally();
        signalScan(false);

        setLastScanResult({
          success: false,
          ...describeVoteFailure(trimmedPayload, res.status, data, res.headers.get("Retry-After")),
        });
      }
    } catch (err) {
      console.warn("Vote submission failed:", err);
      signalScan(false);
      setLastScanResult({ success: false, ...describeLostVote(trimmedPayload) });
    } finally {
      setIsSubmitting(false);
      isSendingRef.current = false;
      cameraHoldUntilRef.current = Date.now() + CAMERA_HOLD_MS;
    }
  };

  // The history holds the latest 100 votes, less any from voided cards; the total counts them all.
  const listedCount = boothData?.recentScans.length ?? 0;
  const totalVotes = boothData?.totalVotes ?? 0;
  const isHistoryPartial = totalVotes > listedCount;

  const awardQuery = scanSearchQuery.trim().toLowerCase();
  const serialQuery = cleanSerial(scanSearchQuery);
  const matchingScans = (boothData?.recentScans ?? []).filter((scan) =>
    scan.awardTitle.toLowerCase().includes(awardQuery) ||
    (serialQuery !== "" && scan.stubSerial?.toUpperCase().includes(serialQuery))
  );

  return (
    <div className="flex-1 flex flex-col justify-between max-w-md lg:max-w-5xl mx-auto w-full space-y-4 pb-12 relative">
      {/* High-visibility full-screen visual flash for loud gyms and iOS Safari */}
      {scanFlash && (
        <div
          aria-hidden="true"
          className={`fixed inset-0 pointer-events-none z-50 transition-opacity duration-300 ${
            scanFlash === 'success'
              ? 'border-[12px] border-(--field) animate-pulse motion-reduce:animate-none'
              : 'border-[12px] border-dashed border-neutral-900 animate-pulse motion-reduce:animate-none'
          }`}
        />
      )}

      {/* 2-Column Responsive Layout for Desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Column 1: Viewfinder & Input Controls */}
        <div className="space-y-4">
          {/* Emergency Voting Freeze Alert Banner */}
          {!isVotingOpen && (
            <div
              role="alert"
              aria-live="assertive"
              className="border-2 border-neutral-900 rounded-lg p-4 bg-white text-neutral-900 space-y-1.5"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-neutral-900 flex-shrink-0" />
                <span className="font-bold text-base">
                  Voting is frozen
                </span>
              </div>
              <p className="text-sm text-neutral-700">
                {canRecordVotes
                  ? "Administrator has temporarily frozen all voting across the venue. Camera scanning and stub redemption are paused until voting is reopened."
                  : "No booth can record votes until voting is reopened."}
              </p>
            </div>
          )}

          {/* Booth Header & Scoped Identity */}
          <div className="border border-neutral-300 p-4 rounded-lg space-y-3 bg-white">
        <div className="flex items-center justify-between gap-3">
          {boothData && <BoothSticker code={boothData.code} size="regular" />}
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-neutral-900 line-clamp-2 break-words">
              {boothData ? boothData.projectTitle : <span className="block h-5 w-3/4 animate-pulse rounded bg-neutral-100 motion-reduce:animate-none" aria-label="Loading booth" />}
            </h2>
            {boothData && (
              <p className="text-xs text-neutral-600 font-mono mt-0.5 select-text">
                Table: {boothData.tableNumber || "Main Hall"}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => fetchBoothTally()}
            className="flex-shrink-0 p-2.5 border border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-900 hover:text-white hover:border-neutral-900 rounded min-h-[44px] min-w-[44px] flex items-center justify-center transition-colors touch-manipulation select-none"
            aria-label="Refresh tally"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        {adminBoothOptions.length > 0 && (
          <div className="pt-2 border-t border-neutral-200 space-y-1">
            <p className="text-sm text-neutral-700 block">
              Booth shown
            </p>
            <SimpleSelect
              value={selectedAdminBoothId}
              onChange={(newBoothId) => {
                setSelectedAdminBoothId(newBoothId);
                fetchBoothTally(newBoothId);
              }}
              options={adminBoothOptions}
              placeholder="Select Booth..."
              ariaLabel="Target Booth Selector"
            />
          </div>
        )}
      </div>

      {!canRecordVotes ? (
        <p className="border border-neutral-300 rounded-lg p-4 bg-white text-sm text-neutral-700">
          View only. Votes are recorded from the booth&apos;s own account.
        </p>
      ) : isVotingOpen ? (
        <QrScanner
          onDecode={handleProcessScan}
          onImageError={handleImageError}
          hint="Show one stub at a time."
          unreadPhotoMessage="No QR code read. Take a photo of one stub only, or type its serial and PIN."
          entryCount={entryCount}
          moreActions={[
            {
              label: showManualInput ? "Hide manual entry" : "Type stub serial and PIN",
              hint: "For stubs the camera cannot read.",
              icon: Keyboard,
              onSelect: () => setShowManualInput(!showManualInput),
            },
          ]}
        />
      ) : (
        <div className="border border-neutral-300 rounded-lg p-8 text-center bg-white space-y-2 min-h-[220px] flex flex-col items-center justify-center">
          <AlertTriangle className="w-8 h-8 text-neutral-700" />
          <p className="text-base font-bold text-neutral-900">Scanner paused</p>
          <p className="text-sm text-neutral-600">
            Viewfinder will automatically resume when voting is reopened.
          </p>
        </div>
      )}
      {/* Both regions stay mounted so screen readers announce what appears in them. */}
      <div role="status" className="empty:m-0">
        {lastScanResult?.success && <ScanResultCard result={lastScanResult} />}
      </div>
      <div role="alert" className="empty:m-0">
        {lastScanResult && !lastScanResult.success && <ScanResultCard result={lastScanResult} />}
      </div>

      {/* Manual Stub Token Input Form */}
      {canRecordVotes && showManualInput && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (isVotingOpen && manualInputText.trim()) {
              void handleProcessScan(manualInputText, "typed");
            }
          }}
          className="border border-neutral-300 p-4 rounded-lg bg-white space-y-3"
        >
          <div className="space-y-1">
            <label htmlFor="manual-stub-input" className="text-sm font-semibold text-neutral-900">
              Stub serial and PIN
            </label>
            <p className="text-xs text-neutral-600">
              Type the Stub Serial and 8-character PIN printed on the stub (Serial.PIN) or paste the QR token.
            </p>
            <input
              id="manual-stub-input"
              name="manualStubToken"
              type="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-label="Stub Serial + PIN or QR Token"
              value={manualInputText}
              onChange={(e) => setManualInputText(e.target.value)}
              disabled={!isVotingOpen}
              placeholder={isVotingOpen ? "B27-B01-0001-S1.9F4A2C8E" : "Voting is paused"}
              className="w-full px-3 py-2 text-base font-mono border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] disabled:opacity-50"
            />
          </div>

          <button
            type="submit"
            disabled={!isVotingOpen || isSubmitting || !manualInputText.trim()}
            className={`${staffButton.ink} w-full disabled:border-neutral-300 disabled:bg-neutral-100 disabled:text-neutral-800 disabled:opacity-100`}
          >
            {!isVotingOpen ? "Voting is frozen" : isSubmitting ? "Recording vote..." : "Record vote"}
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      )}
    </div>

      {/* Column 2: Scoped Booth Live Tally & Scan History */}
      <div className="space-y-4">
        <div className="border border-neutral-300 p-4 rounded-lg space-y-3 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-300 pb-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-pressed={activeTallyTab === "tally"}
                onClick={() => setActiveTallyTab("tally")}
                className={`text-sm px-2.5 sm:px-3 py-2 rounded font-semibold transition-colors min-h-[44px] flex items-center gap-1.5 whitespace-nowrap touch-manipulation select-none ${
                  activeTallyTab === "tally"
                    ? "border-[1.5px] border-neutral-900 bg-(--paper) text-neutral-900"
                    : "border border-neutral-300 text-neutral-700 hover:border-neutral-700"
                }`}
              >
                <Award className="w-3.5 h-3.5 flex-shrink-0" />
                <span>Tallies</span>
              </button>
              <button
                type="button"
                aria-pressed={activeTallyTab === "history"}
                onClick={() => setActiveTallyTab("history")}
                className={`text-sm px-2.5 sm:px-3 py-2 rounded font-semibold transition-colors min-h-[44px] flex items-center gap-1.5 whitespace-nowrap touch-manipulation select-none ${
                  activeTallyTab === "history"
                    ? "border-[1.5px] border-neutral-900 bg-(--paper) text-neutral-900"
                    : "border border-neutral-300 text-neutral-700 hover:border-neutral-700"
                }`}
              >
                <History className="w-3.5 h-3.5 flex-shrink-0" />
                <span>History</span>
                <span className="font-mono tabular-nums text-xs border border-neutral-300 px-1 rounded">
                  {listedCount}{isHistoryPartial ? "+" : ""}
                </span>
              </button>
            </div>

            {boothData && (
              <span className="ml-auto font-mono tabular-nums text-sm font-bold text-neutral-900 select-text whitespace-nowrap shrink-0">
                {boothData.totalVotes} {boothData.totalVotes === 1 ? "vote" : "votes"}
              </span>
            )}
          </div>

          {activeTallyTab === "tally" ? (
            <div className="space-y-1.5 divide-y divide-neutral-200">
              {!boothData ? (
                <div aria-hidden="true" className="space-y-2 pt-1">
                  {[0, 1, 2].map((index) => (
                    <div key={index} className="h-6 animate-pulse rounded bg-neutral-100 motion-reduce:animate-none" />
                  ))}
                </div>
              ) : boothData.awardTallies.length === 0 ? (
                <p className="text-sm text-neutral-700 text-center py-2">
                  {canRecordVotes ? "No votes yet. Scan a stub to record the first one." : "No votes yet."}
                </p>
              ) : (
                boothData.awardTallies.map((tally) => (
                  <div key={tally.slotNumber} className="pt-1.5 flex items-center justify-between gap-2 text-xs">
                    <span className="text-neutral-800 font-medium min-w-0 break-words text-sm">
                      <span className="font-(family-name:--font-display) font-extrabold text-neutral-900 mr-2">{tally.slotNumber}</span>
                      {tally.awardTitle}
                    </span>
                    <span className="font-mono tabular-nums text-base font-semibold text-neutral-900 select-text shrink-0">
                      {tally.count}
                    </span>
                  </div>
                ))
              )}
            </div>
          ) : (
            /* Full Scan History Tab with Search Filter */
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-neutral-700 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="scan-history-search"
                  name="scanSearchQuery"
                  type="text"
                  aria-label="Search stub serial or award"
                  value={scanSearchQuery}
                  onChange={(e) => setScanSearchQuery(e.target.value)}
                  placeholder="Stub or award"
                  className="w-full pl-9 pr-3 py-2 text-base font-mono placeholder:text-neutral-500 border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
                />
              </div>

              {isHistoryPartial && (
                <p className="text-sm text-neutral-700">
                  Showing {listedCount} of {totalVotes} votes, newest first. Search covers only these.
                </p>
              )}

              {listedCount === 0 ? (
                !isHistoryPartial && (
                  <p className="text-xs text-neutral-700 font-mono text-center py-4">
                    No verified scans recorded for this booth.
                  </p>
                )
              ) : matchingScans.length === 0 ? (
                <p role="status" className="text-sm text-neutral-700 text-center py-4">
                  {isHistoryPartial ? "No match in the votes shown." : "No votes match that search."}
                </p>
              ) : (
                <div className="divide-y divide-neutral-100 max-h-72 overflow-y-auto pr-1">
                  {matchingScans
                    .map((scan, idx) => (
                      <div key={`${scan.scannedAt}-${idx}`} className="py-2 flex items-center justify-between text-xs">
                        <div className="min-w-0 pr-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-neutral-900 break-words">{scan.awardTitle}</span>
                            {scan.slotNumber && (
                              <span className="font-mono text-xs border border-neutral-300 px-1 rounded text-neutral-700 shrink-0">
                                Slot {scan.slotNumber}
                              </span>
                            )}
                          </div>
                          <span className="font-mono tabular-nums text-xs text-neutral-700 select-text block">
                            Stub: {scan.stubSerial || "Verified QR"}
                          </span>
                        </div>
                        <div className="text-right flex-shrink-0 font-mono tabular-nums text-xs text-neutral-700">
                          <div>{new Date(scan.scannedAt).toLocaleDateString([], { month: "short", day: "numeric" })}</div>
                          <div>{new Date(scan.scannedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</div>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}

