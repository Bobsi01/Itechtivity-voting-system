"use client";

import { useId, useState } from "react";
import { Printer, ArrowRight, Crosshair } from "lucide-react";
import { ActionMenu } from "@/components/ui/action-menu";
import { ConfirmDialog, staffButton } from "@/components/staff/staff-ui";
import { toast } from "sonner";
import { describeApiError } from "@/lib/http/api-error";
import { staffFetch } from "@/lib/http/staff-fetch";

interface BatchGeneratorCardProps {
  onBatchGenerated: () => void;
  /** From the batch history, so it survives a reload that this card's own busy state does not. */
  isBatchInProgress: boolean;
  isHistoryLoading: boolean;
}

export function BatchGeneratorCard({ onBatchGenerated, isBatchInProgress, isHistoryLoading }: BatchGeneratorCardProps) {

  const presetsLabelId = useId();
  const [cardCount, setCardCount] = useState<string>("20");
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isConfirmingSecondBatch, setIsConfirmingSecondBatch] = useState<boolean>(false);

  const MAX_CARDS = 140;
  const presets = [
    { cards: 4, sheets: 1 },
    { cards: 20, sheets: 5 },
    { cards: 60, sheets: 15 },
    { cards: 140, sheets: 35 },
  ];

  const calculatedSheets = Math.ceil(Number(cardCount) / 4);

  const handleGenerate = (e: React.FormEvent) => {

    e.preventDefault();

    if (!Number.isInteger(Number(cardCount)) || Number(cardCount) < 4 || Number(cardCount) % 4 !== 0) {
      toast.error("Minimum batch size is 4 cards (1 A4 sheet)");
      return;
    }

    if (Number(cardCount) > MAX_CARDS) {
      toast.error(`Maximum batch size is ${MAX_CARDS} cards (${MAX_CARDS / 4} A4 sheets)`);
      return;
    }

    if (isBatchInProgress) {
      setIsConfirmingSecondBatch(true);
      return;
    }

    void generateBatch();
  };

  const generateBatch = async () => {

    setIsGenerating(true);
    const toastId = toast.loading(
      `Rendering ${cardCount} cards across ${calculatedSheets} A4 ${calculatedSheets === 1 ? "sheet" : "sheets"}...`
    );

    try {
      const res = await staffFetch("/api/production/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ totalCards: Number(cardCount) }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        toast.error(describeApiError(res.status, data, "Batch generation failed", res.headers.get("Retry-After")), { id: toastId });
        setIsGenerating(false);
        return;
      }

      toast.success(
        `Batch #${data.batch.batchNumber} generated! (${data.batch.totalSheets} A4 ${data.batch.totalSheets === 1 ? "sheet" : "sheets"} ready)`,
        { id: toastId }
      );
      const unprinted: string[] = data.batch.unprintedLogoCodes ?? [];
      if (unprinted.length > 0) {
        // Stays up long enough to be read before the sheets go to the printer
        toast.warning(`Logos not printed for ${unprinted.join(", ")}. Ask an admin to upload a PNG or JPEG.`, {
          duration: 30000,
        });
      }
      onBatchGenerated();
    } catch (err) {
      toast.error("Network error during generation", { id: toastId });
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="border border-neutral-300 p-5 rounded-md space-y-4 bg-(--card)">
      <div className="flex items-center justify-between border-b border-neutral-300 pb-3">
        <div className="flex items-center gap-2.5">
          <Printer className="w-5 h-5 text-neutral-800" strokeWidth={1.75} />
          <div>
            <h2 className="font-(family-name:--font-display) text-lg font-extrabold leading-tight text-neutral-900">
              New print batch
            </h2>
            <p className="text-sm text-neutral-600">
              A4 vellum, four cards per sheet, 5 mm margins.
            </p>
          </div>
        </div>
        <ActionMenu
          label="Printer tools"
          iconOnly
          groups={[
            {
              items: [
                {
                  label: "Print calibration sheet",
                  hint: "Check printer alignment before a full batch.",
                  icon: Crosshair,
                  onSelect: () => window.open("/api/production/calibration", "_blank", "noopener,noreferrer"),
                },
              ],
            },
          ]}
        />
      </div>

      <form onSubmit={handleGenerate} className="space-y-4">
        {/* Preset Selector */}
        <div className="space-y-1.5" role="group" aria-labelledby={presetsLabelId}>
          <p id={presetsLabelId} className="text-sm font-semibold text-neutral-900">
            Batch size
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {presets.map((preset) => (
              <button
                key={preset.cards}
                type="button"
                onClick={() => setCardCount(String(preset.cards))}
                className={`p-2.5 border rounded text-left transition-colors min-h-[44px] flex flex-col justify-center touch-manipulation select-none ${
                  Number(cardCount) === preset.cards
                    ? "border-neutral-900 bg-neutral-900 text-(--card) font-bold [&_span]:text-(--card)"
                    : "border-neutral-300 hover:border-neutral-600"
                }`}
              >
                <span className="text-sm font-mono tabular-nums text-neutral-900">{preset.cards} cards</span>
                <span className="text-xs font-mono tabular-nums text-neutral-700">
                  {preset.sheets} A4 {preset.sheets === 1 ? "sheet" : "sheets"}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Custom Input & Action Button */}
        <div className="flex flex-col items-stretch gap-3 pt-1">
          <div className="flex-1 space-y-1.5">
            <label className="text-sm font-semibold text-neutral-900" htmlFor="batch-generator-card-field-1">
              Or exact number of cards (multiple of 4, up to {MAX_CARDS})
            </label>
            <input id="batch-generator-card-field-1"
              aria-label="Exact card quantity"
              required
              type="number"
              min={4}
              max={MAX_CARDS}
              step={4}
              value={cardCount}
              onChange={(e) => setCardCount(e.target.value)}
              className="w-full px-3 py-2 text-base font-mono border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
            />
          </div>

          <p className="text-sm font-mono tabular-nums text-neutral-700">
            {Number(cardCount) >= 4 && Number(cardCount) <= MAX_CARDS && Number(cardCount) % 4 === 0
              ? `Output: ${calculatedSheets} A4 ${calculatedSheets === 1 ? "sheet" : "sheets"}`
              : `Choose a multiple of 4 between 4 and ${MAX_CARDS}.`}
          </p>
          {isBatchInProgress && !isGenerating && (
            <p role="status" className="text-sm font-semibold text-neutral-900">
              A batch is being made now. It shows Completed in the list when it is ready.
            </p>
          )}
          <button
            type="submit"
            disabled={isGenerating || isHistoryLoading}
            className={`${staffButton.primary} min-h-13 w-full text-base`}
          >
            <span>{isGenerating ? "Rendering PDF..." : "Generate PDF"}</span>
            <ArrowRight aria-hidden="true" />
          </button>
        </div>
      </form>

      <ConfirmDialog
        isOpen={isConfirmingSecondBatch}
        title="Make another batch?"
        body="A batch is still being made. Starting another one creates a second set of cards with new serial numbers."
        confirmLabel="Make another batch"
        onCancel={() => setIsConfirmingSecondBatch(false)}
        onConfirm={() => {
          setIsConfirmingSecondBatch(false);
          void generateBatch();
        }}
      />
    </div>
  );
}
