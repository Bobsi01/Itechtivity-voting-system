"use client";

import { Eye, Trophy } from "lucide-react";
import { BoothSticker } from "@/components/staff/booth-sticker";
import type { PodiumPlaceData } from "@/lib/awards/standings";

export interface StageBooth {
  boothCode: string;
  projectTitle: string;
  category: string;
  tableNumber: string | null;
  teamMembers: string | null;
  votes: number;
}

interface PodiumPlaceProps {
  place: PodiumPlaceData<StageBooth>;
  isRevealed: boolean;
  onReveal: () => void;
}

const PLACE_NAMES = { 1: "1st", 2: "2nd", 3: "3rd" } as const;

// Phones read 1st, 2nd, 3rd; wide screens put the winner in the middle.
const PLACE_ORDER = { 1: "order-1 md:order-2", 2: "order-2 md:order-1", 3: "order-3" } as const;

/** One podium place. Nothing hints at a tie until the place is revealed. */
export function PodiumPlace({ place, isRevealed, onReveal }: PodiumPlaceProps) {

  const isWinner = place.rank === 1;
  const name = `${PLACE_NAMES[place.rank]} place`;
  const canReveal = place.entries.length > 0 || place.isSkipped;
  const votes = place.entries[0]?.votes ?? 0;

  return (
    <section
      aria-label={name}
      className={`min-w-0 rounded-lg bg-(--card) space-y-4 stage-tiny:space-y-2 text-center ${PLACE_ORDER[place.rank]} ${
        isWinner ? "border-2 border-neutral-900 p-6 sm:p-8 md:-translate-y-4 stage-short:translate-y-0 stage-short:p-5 stage-tiny:p-4" : "border border-neutral-300 p-6 stage-short:p-5 stage-tiny:p-4"
      }`}
    >
      <div className="flex items-center justify-center gap-2 border-b border-neutral-200 pb-3 stage-tiny:pb-2">
        {isWinner && <Trophy aria-hidden="true" className="size-5 shrink-0 text-neutral-900" />}
        <h3 className={isWinner ? "text-xl font-extrabold text-neutral-900 lg:text-2xl 2xl:text-3xl" : "text-base font-bold text-neutral-900 lg:text-xl 2xl:text-2xl"}>
          {isRevealed && place.isTied ? `Tie for ${name}` : name}
        </h3>
      </div>

      {!canReveal ? (
        <p className="py-6 font-mono text-xs text-neutral-700">No qualifying votes</p>
      ) : !isRevealed ? (
        <div className={isWinner ? "py-8" : "py-6"}>
          <button
            type="button"
            onClick={onReveal}
            className={`mx-auto flex min-h-11 items-center justify-center gap-2 rounded font-bold touch-manipulation select-none ${
              isWinner
                ? "border-2 border-(--spot) bg-(--spot) px-6 py-3 text-base text-(--ink) hover:bg-(--spot-hover) motion-safe:transition-all motion-safe:active:scale-[0.98]"
                : "border border-neutral-300 bg-white px-4 py-2 text-xs text-neutral-900 transition-colors hover:border-neutral-900 hover:bg-neutral-900 hover:text-white"
            }`}
          >
            {isWinner ? <Trophy aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-3.5" />}
            <span>{isWinner ? "Reveal the winner" : `Reveal ${name}`}</span>
          </button>
        </div>
      ) : place.isSkipped ? (
        <p className="py-6 text-sm text-neutral-900 lg:text-lg 2xl:text-2xl">No {name}, because booths tied for a higher place.</p>
      ) : (
        <div className="space-y-4 stage-tiny:space-y-2">
          <ul className={place.isTied ? "divide-y divide-neutral-200" : undefined}>
            {place.entries.map((booth) => (
              <li key={booth.boothCode} className={place.isTied ? "space-y-1 py-3 stage-short:py-2 first:pt-0" : "space-y-2"}>
                {/* A scaled sticker takes no layout space, so the margins hold it clear of the title */}
                <BoothSticker
                  code={booth.boothCode}
                  size="regular"
                  className={`mx-auto ${
                    isWinner && !place.isTied ? "my-4 scale-125 lg:my-6 lg:scale-150 stage-tiny:my-1 stage-tiny:scale-100" : "mb-2 lg:my-4 lg:scale-125 stage-short:my-1 stage-short:scale-100"
                  }`}
                />
                <h4
                  className={`break-words text-neutral-900 ${
                    isWinner && !place.isTied
                      ? "font-(family-name:--font-display) text-2xl font-extrabold leading-tight lg:text-4xl 2xl:text-5xl stage-tiny:text-3xl"
                      : "text-base font-bold leading-snug lg:text-2xl 2xl:text-3xl"
                  }`}
                >
                  {booth.projectTitle}
                </h4>
                <p className="font-mono text-xs text-neutral-600 lg:text-base 2xl:text-xl">
                  Table {booth.tableNumber || "TBD"}, {booth.category}
                </p>
                {isWinner && booth.teamMembers && (
                  <p className="break-words text-xs font-medium text-neutral-700 lg:text-base 2xl:text-xl">{booth.teamMembers}</p>
                )}
              </li>
            ))}
          </ul>
          <p className="border-t border-neutral-200 pt-3 font-mono text-base font-bold tabular-nums text-neutral-900 lg:text-2xl 2xl:text-4xl">
            {votes} {votes === 1 ? "vote" : "votes"}{place.isTied ? " each" : ""}
          </p>
          {place.isTied && (
            <p className="text-sm text-neutral-900 lg:text-lg 2xl:text-2xl">These booths have equal votes. The organizers will decide.</p>
          )}
        </div>
      )}
    </section>
  );
}
