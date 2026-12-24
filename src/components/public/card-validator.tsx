"use client";

import { useState, useCallback, useRef } from "react";
import { AlertCircle, Camera, Keyboard, Loader2, RotateCcw, Search } from "lucide-react";
import { QrScanner } from "@/components/ui/qr-scanner";
import { playAudioFeedback, triggerHaptic } from "@/lib/scanner/feedback";
import styles from "./card-validator.module.css";

interface VotedBooth {
  code: string;
  projectTitle: string;
  tableNumber: string | null;
}

interface ValidatedStub {
  slotNumber: number;
  awardTitle: string;
  stubSerial: string;
  status: "INACTIVE" | "ACTIVATED" | "REDEEMED" | "VOID";
  isRedeemed: boolean;
  redeemedAt: string | null;
  votedBooth: VotedBooth | null;
}

interface ValidatedDemographics {
  buyerName: string;
  buyerType: string;
  buyerTypeLabel: string;
  program: string | null;
  yearAndSection: string | null;
  studentNumber: string | null;
  affiliation: string | null;
  academicAffiliation: string | null;
  registeredAt: string;
}

interface ValidatedCardData {
  cardSerial: string;
  masterQrHash: string;
  status: "GENERATED" | "ACTIVATED" | "VOID";
  activatedAt: string | null;
  batchNumber: number | null;
}

interface StubsSummary {
  total: number;
  redeemed: number;
  available: number;
  void: number;
}

interface ValidationApiResponse {
  success: boolean;
  card?: ValidatedCardData;
  demographics?: ValidatedDemographics | null;
  stubsSummary?: StubsSummary;
  stubs?: ValidatedStub[];
  error?: string;
  message?: string;
}

const CARD_STATUS_COPY: Record<ValidatedCardData["status"], { label: string; detail: string }> = {
  ACTIVATED: { label: "Activated", detail: "This card is registered and can vote. Each unused stub below is still good for one vote." },
  GENERATED: { label: "Not activated", detail: "This card was printed but not registered. Take it to the registration counter before you vote." },
  VOID: { label: "Void", detail: "Event staff cancelled this card. None of its stubs can be used." },
};

const STUB_STATUS_COPY: Record<ValidatedStub["status"], string> = {
  ACTIVATED: "Unused",
  REDEEMED: "Used",
  INACTIVE: "Not activated",
  VOID: "Void",
};

export function CardValidator() {

  const [activeTab, setActiveTab] = useState<"camera" | "manual">("camera");
  const [manualCode, setManualCode] = useState("");
  const [isValidating, setIsValidating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<ValidationApiResponse | null>(null);
  const lastValidatedCodeRef = useRef<string>("");

  const executeValidation = useCallback(async (codeToValidate: string) => {

    const trimmed = codeToValidate.trim();
    if (!trimmed) {
      setErrorMessage("Please enter or scan a validation code.");
      return;
    }

    setIsValidating(true);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/cards/validate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ code: trimmed }),
      });

      const data: ValidationApiResponse = await response.json();

      if (response.ok && data.success) {
        setResult(data);
        playAudioFeedback(true);
        triggerHaptic(true);
        lastValidatedCodeRef.current = trimmed;
      } else {
        const errorText =
          response.status === 413
            ? "That code is too long. Check it and try again."
            : data.message ||
          (response.status === 429
            ? "Rate limit exceeded. Please wait a moment before trying again."
            : response.status === 404
              ? "No bingo card found matching the provided code."
              : response.status === 400
                ? "Invalid serial format or QR code. Enter a card serial like B27-B01-0001 or scan a valid QR code."
                : "Unable to validate card. Please try again.");
        setErrorMessage(errorText);
        setResult(null);
        playAudioFeedback(false);
        triggerHaptic(false);
      }
    } catch {
      const networkError = "Network error. Please check your connection and retry.";
      setErrorMessage(networkError);
      setResult(null);
      playAudioFeedback(false);
      triggerHaptic(false);
    } finally {
      setIsValidating(false);
    }
  }, []);

  const handleManualSubmit = (e: React.FormEvent) => {

    e.preventDefault();
    void executeValidation(manualCode);
  };

  const handleQrDecode = useCallback(
    (decodedText: string) => {

      if (isValidating) return;
      if (decodedText === lastValidatedCodeRef.current && result) return;
      void executeValidation(decodedText);
    },
    [executeValidation, isValidating, result]
  );

  const handleReset = () => {

    setResult(null);
    setErrorMessage(null);
    setManualCode("");
    lastValidatedCodeRef.current = "";
  };

  const card = result?.card;
  const cardCopy = card ? CARD_STATUS_COPY[card.status] : null;

  return (
    <div className={styles.validator}>
      {!card && (
        <>
          <div className={styles.modes} role="group" aria-label="How to enter your card">
            <button
              type="button"
              aria-pressed={activeTab === "camera"}
              onClick={() => {

                setActiveTab("camera");
                setErrorMessage(null);
              }}
            >
              <Camera size={18} aria-hidden="true" />
              Scan QR
            </button>
            <button
              type="button"
              aria-pressed={activeTab === "manual"}
              onClick={() => {

                setActiveTab("manual");
                setErrorMessage(null);
              }}
            >
              <Keyboard size={18} aria-hidden="true" />
              Type serial
            </button>
          </div>

          {activeTab === "camera" && (
            <div className={styles.scanArea}>
              <QrScanner autoStart={false} imageInput hint="Show one QR code at a time." onDecode={handleQrDecode} />
              <p className={styles.hint}>Point the camera at the large QR on your card, or at any stub.</p>
            </div>
          )}

          {activeTab === "manual" && (
            <form onSubmit={handleManualSubmit} className={styles.form}>
              <label htmlFor="manual-serial-input">Card or stub serial</label>
              <input
                id="manual-serial-input"
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="B27-B01-0001"
                maxLength={200}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck="false"
                autoFocus
              />
              <p className={styles.hint}>Printed under the QR. Stub serials end in -S1 to -S6.</p>
              <button type="submit" className={styles.submit} disabled={isValidating || !manualCode.trim()}>
                {isValidating ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <Search size={18} aria-hidden="true" />}
                {isValidating ? "Checking" : "Check card"}
              </button>
            </form>
          )}

          {isValidating && activeTab === "camera" && (
            <p role="status" aria-live="polite" className={styles.checking}>
              <Loader2 size={18} className="animate-spin" aria-hidden="true" />
              Checking your card
            </p>
          )}
        </>
      )}

      {errorMessage && (
        <div role="alert" className={styles.error}>
          <AlertCircle size={20} aria-hidden="true" />
          <p>{errorMessage}</p>
        </div>
      )}

      {card && cardCopy && (
        <div className={styles.result}>
          <section className={styles.cardTicket} data-status={card.status} aria-labelledby="card-result-title">
            <div className={styles.ticketTop}>
              <h2 id="card-result-title" className={styles.serial}><span className="sr-only">Card </span>{card.cardSerial}</h2>
              <span className={styles.cardStatus}>{cardCopy.label}</span>
            </div>
            <p>{cardCopy.detail}</p>
            {result.stubsSummary && card.status === "ACTIVATED" && (
              <p className={styles.count}>
                <strong>{result.stubsSummary.available}</strong> of {result.stubsSummary.total} stubs unused
              </p>
            )}
          </section>

          {result.stubs && result.stubs.length > 0 && (
            <section aria-labelledby="stub-result-title">
              <h2 id="stub-result-title" className={styles.sectionTitle}>Your award stubs</h2>
              <ul className={styles.stubs}>
                {result.stubs.map((stub) => (
                  <li key={stub.slotNumber} className={styles.stub} data-status={stub.status}>
                    <span className={styles.slot}>{stub.slotNumber}</span>
                    <span className={styles.stubState}>{STUB_STATUS_COPY[stub.status]}</span>
                    <span className={styles.award}>{stub.awardTitle}</span>
                    {stub.status === "REDEEMED" && stub.votedBooth && (
                      <span className={styles.voted}>Given to {stub.votedBooth.code}, {stub.votedBooth.projectTitle}</span>
                    )}
                    <span className={styles.stubSerial}>{stub.stubSerial}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={styles.owner} aria-labelledby="owner-result-title">
            <h2 id="owner-result-title" className={styles.sectionTitle}>Registered to</h2>
            {result.demographics ? (
              <dl>
                <div>
                  <dt>Name</dt>
                  <dd className="select-text">{result.demographics.buyerName}</dd>
                </div>
                <div>
                  <dt>Attendee type</dt>
                  <dd>{result.demographics.buyerTypeLabel}</dd>
                </div>
                {result.demographics.academicAffiliation && (
                  <div>
                    <dt>Affiliation</dt>
                    <dd>{result.demographics.academicAffiliation}</dd>
                  </div>
                )}
                {result.demographics.studentNumber && (
                  <div>
                    <dt>Student ID</dt>
                    <dd className="select-text">{result.demographics.studentNumber}</dd>
                  </div>
                )}
                {result.demographics.registeredAt && (
                  <div>
                    <dt>Registered</dt>
                    <dd>{new Date(result.demographics.registeredAt).toLocaleString()}</dd>
                  </div>
                )}
              </dl>
            ) : (
              <p className={styles.private}>Attendee details are private. Ask the registration counter if something looks wrong.</p>
            )}
            {card.batchNumber !== null && <p className={styles.batch}>Print batch {card.batchNumber}</p>}
          </section>

          <button type="button" onClick={handleReset} className={styles.reset}>
            <RotateCcw size={18} aria-hidden="true" />
            Check another card
          </button>
        </div>
      )}
    </div>
  );
}
