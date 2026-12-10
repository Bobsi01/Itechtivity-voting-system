"use client";

import { useCallback, useState, useEffect } from "react";
import Link from "next/link";
import { Trophy, Maximize, Minimize, ArrowLeft, Eye, EyeOff } from "lucide-react";
import { subscribeToVoteEvents, createResilientPoller } from "@/lib/appwrite/client";
import { Wordmark } from "@/components/public/wordmark";
import { BoothSticker } from "@/components/staff/booth-sticker";

export interface StageAwardData {
  id: string;
  slotNumber: number;
  title: string;
  description: string | null;
  winners: Array<{
    rank: number;
    boothCode: string;
    projectTitle: string;
    category: string;
    tableNumber: string | null;
    teamMembers: string | null;
    votes: number;
  }>;
}

interface AwardsStageProps {
  awards: StageAwardData[];
}

interface StatsApiResponse {
  success: boolean;
  leaderboard?: Array<{
    boothId: string;
    code: string;
    projectTitle: string;
    category: string;
    tableNumber?: string | null;
    teamMembers?: string | null;
    totalVotes: number;
    awardCounts: Record<string, number>;
  }>;
}

export function AwardsStage({ awards }: AwardsStageProps) {

  const [stageAwards, setStageAwards] = useState<StageAwardData[]>(awards);
  const [selectedSlot, setSelectedSlot] = useState<number>(awards[0]?.slotNumber ?? 1);
  const [revealedRanks, setRevealedRanks] = useState<Record<number, boolean>>({});
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const currentAward = stageAwards.find((a) => a.slotNumber === selectedSlot) || stageAwards[0];
  const availableRanks = currentAward
    ? [1, 2, 3].filter((rank) => Boolean(currentAward.winners[rank - 1]))
    : [];
  const isAllRevealed = availableRanks.length > 0
    ? availableRanks.every((rank) => Boolean(revealedRanks[rank]))
    : Boolean(revealedRanks[1] && revealedRanks[2] && revealedRanks[3]);

  useEffect(() => {

    const fetchLatestStats = async () => {

      try {
        const res = await fetch("/api/admin/stats");
        if (!res.ok) return;
        const data: StatsApiResponse = await res.json();
        if (!data.success || !Array.isArray(data.leaderboard)) return;

        setStageAwards((prevAwards) => {
          return prevAwards.map((award) => {
            const candidates = (data.leaderboard || [])
              .map((booth) => ({
                boothCode: booth.code,
                projectTitle: booth.projectTitle,
                category: booth.category,
                tableNumber: booth.tableNumber ?? null,
                teamMembers: booth.teamMembers ?? null,
                votes: booth.awardCounts[award.title] ?? 0,
              }))
              .filter((c) => c.votes > 0)
              .sort((a, b) => b.votes - a.votes)
              .slice(0, 3)
              .map((c, idx) => ({ ...c, rank: idx + 1 }));

            if (candidates.length === 0) return award;

            return {
              ...award,
              winners: candidates,
            };
          });
        });
      } catch (err) {
        console.warn("AwardsStage polling fallback error:", err);
      }
    };

    const poller = createResilientPoller(fetchLatestStats, {
      initialIntervalMs: 5000,
      maxIntervalMs: 30000,
      backoffFactor: 1.5,
    });

    const unsubscribe = subscribeToVoteEvents((payload) => {
      setStageAwards((prevAwards) => {
        return prevAwards.map((award) => {
          if (award.id !== payload.awardId && award.slotNumber !== payload.slotNumber) {
            return award;
          }

          const updatedWinners = [...award.winners];
          const existingIndex = updatedWinners.findIndex((w) => w.boothCode === payload.boothCode);

          if (existingIndex >= 0) {
            updatedWinners[existingIndex] = {
              ...updatedWinners[existingIndex],
              votes: payload.totalVotesForAward,
            };
          } else {
            const knownBooth = prevAwards
              .flatMap((a) => a.winners)
              .find((w) => w.boothCode === payload.boothCode);

            updatedWinners.push({
              rank: 0,
              boothCode: payload.boothCode,
              projectTitle: knownBooth?.projectTitle ?? `Booth ${payload.boothCode}`,
              category: knownBooth?.category ?? "Capstone",
              tableNumber: knownBooth?.tableNumber ?? null,
              teamMembers: knownBooth?.teamMembers ?? null,
              votes: payload.totalVotesForAward,
            });
          }

          updatedWinners.sort((a, b) => b.votes - a.votes);
          const reRanked = updatedWinners.slice(0, 3).map((item, idx) => ({
            ...item,
            rank: idx + 1,
          }));

          return {
            ...award,
            winners: reRanked,
          };
        });
      });

      poller.reset();
    });

    poller.start();

    return () => {
      unsubscribe();
      poller.stop();
    };
  }, []);

  const toggleFullscreen = useCallback(() => {

    if (!document.fullscreenElement) {
      document.documentElement
        .requestFullscreen()
        .then(() => setIsFullscreen(true))
        .catch((error: unknown) => {
          console.warn("Unable to enter fullscreen mode:", error);
        });
    } else {
      document
        .exitFullscreen()
        .then(() => setIsFullscreen(false))
        .catch((error: unknown) => {
          console.warn("Unable to exit fullscreen mode:", error);
        });
    }
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        const currentIndex = stageAwards.findIndex((a) => a.slotNumber === selectedSlot);
        if (currentIndex === -1 || stageAwards.length === 0) return;
        const delta = event.key === "ArrowRight" ? 1 : -1;
        const nextIndex = (currentIndex + delta + stageAwards.length) % stageAwards.length;
        setSelectedSlot(stageAwards[nextIndex].slotNumber);
        setRevealedRanks({});
      } else if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        toggleFullscreen();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedSlot, stageAwards, toggleFullscreen]);

  const handleRevealAll = () => {

    setRevealedRanks({ 1: true, 2: true, 3: true });
  };

  const handleResetReveals = () => {

    setRevealedRanks({});
  };

  const toggleRank = (rank: number) => {

    setRevealedRanks((prev) => ({ ...prev, [rank]: !prev[rank] }));
  };

  if (!currentAward) {
    return (
      <div className="p-12 text-center text-sm font-mono border border-neutral-300 rounded-lg">
        No active awards configured for stage presentation.
      </div>
    );
  }

  return (
    <div className="min-h-[80dvh] flex flex-col justify-between space-y-8">
      {/* Top Ceremony Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-300 pb-4">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-800 border border-neutral-300 px-3 py-2 rounded min-h-[44px] whitespace-nowrap shrink-0 touch-manipulation select-none"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Exit stage</span>
          </Link>
          <div>
            <h1 className="text-xl sm:text-2xl text-neutral-900">
              <Wordmark />
              <span className="sr-only"> awards ceremony</span>
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={isAllRevealed}
            onClick={isAllRevealed ? handleResetReveals : handleRevealAll}
            className={`px-3 py-2 rounded text-xs font-bold min-h-[44px] flex items-center gap-1.5 transition-colors touch-manipulation select-none ${
              isAllRevealed
                ? "border-2 border-neutral-900 bg-neutral-900 text-white"
                : "border border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-900 hover:text-white hover:border-neutral-900"
            }`}
          >
            {isAllRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{isAllRevealed ? "Hide standings" : "Reveal all"}</span>
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-2.5 border border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-900 hover:text-white hover:border-neutral-900 rounded min-h-[44px] min-w-[44px] flex items-center justify-center transition-colors touch-manipulation select-none"
            aria-label="Toggle Fullscreen"
          >
            {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Award Category Selector Bar — scrollable compact labels on mobile, full titles on desktop */}
      <div className="flex overflow-x-auto sm:flex-wrap items-center gap-2 pb-1">
        {stageAwards.map((award) => (
          <button
            key={award.id}
            type="button"
            aria-label={`Slot ${award.slotNumber}: ${award.title}`}
            onClick={() => {
              setSelectedSlot(award.slotNumber);
              setRevealedRanks({});
            }}
            className={`px-3 sm:px-4 py-2.5 rounded border text-xs font-bold whitespace-nowrap shrink-0 min-h-[44px] flex items-center justify-center transition-colors touch-manipulation select-none ${
              selectedSlot === award.slotNumber
                ? "border-2 border-neutral-900 bg-neutral-900 text-white"
                : "border-neutral-300 bg-white text-neutral-800 hover:border-neutral-900"
            }`}
          >
            <span><span className="font-(family-name:--font-display) font-extrabold mr-1.5">{award.slotNumber}</span>{award.title}</span>
          </button>
        ))}
      </div>

      {/* Main Stage Presentation Centerpiece */}
      <div className="space-y-8 flex-1 flex flex-col justify-between">
        <div className="text-center space-y-3 border-b-2 border-dashed border-neutral-900 pb-6">
          <p className="font-(family-name:--font-display) text-6xl sm:text-7xl font-black leading-none text-neutral-900" aria-hidden="true">
            {currentAward.slotNumber}
          </p>
          <h2 className="font-(family-name:--font-display) text-3xl sm:text-5xl font-extrabold leading-tight text-neutral-900">
            {currentAward.title}
          </h2>
          <p className="text-base text-neutral-700 max-w-xl mx-auto">
            {currentAward.description || "Official Capstone Award presented by the University of Caloocan City."}
          </p>
        </div>

        {/* Podium Layout: Mobile 1st -> 2nd -> 3rd; Desktop 2nd | 1st | 3rd */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-end">
          {/* 2nd Place / 1st Runner Up */}
          <div className="border border-neutral-300 rounded-lg p-6 bg-(--card) space-y-4 order-2 md:order-1 text-center">
            <div className="border-b border-neutral-200 pb-2">
              <p className="text-base font-bold text-neutral-900">2nd place</p>
            </div>

            {currentAward.winners[1] ? (
              <div className="space-y-3">
                {revealedRanks[2] ? (
                  <>
                    <div className="space-y-1">
                      <BoothSticker code={currentAward.winners[1].boothCode} size="regular" className="mx-auto mb-2" />
                      <h4 className="text-base font-bold text-neutral-900 leading-snug">
                        {currentAward.winners[1].projectTitle}
                      </h4>
                      <p className="text-xs text-neutral-600 font-mono">
                        Table {currentAward.winners[1].tableNumber || "TBD"}, {currentAward.winners[1].category}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-neutral-200">
                      <span className="font-mono tabular-nums text-sm font-bold text-neutral-900">
                        {currentAward.winners[1].votes} {currentAward.winners[1].votes === 1 ? "Vote" : "Votes"}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="py-6 space-y-2">
                    <button
                      type="button"
                      onClick={() => toggleRank(2)}
                      className="px-4 py-2 border border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-900 hover:text-white hover:border-neutral-900 rounded text-xs font-bold min-h-[44px] flex items-center justify-center gap-1.5 mx-auto transition-colors touch-manipulation select-none"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Reveal 2nd place</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-neutral-700 font-mono py-6">No qualifying votes</p>
            )}
          </div>

          {/* 1st Place / Champion (Elevated Center on Desktop, First on Mobile) */}
          <div className="border-2 border-neutral-900 rounded-lg p-8 bg-(--card) space-y-4 order-1 md:order-2 text-center md:-translate-y-4">
            <div className="border-b border-neutral-200 pb-3 flex items-center justify-center gap-2">
              <Trophy className="w-5 h-5 text-neutral-900 shrink-0" />
              <p className="text-xl font-extrabold text-neutral-900">1st place</p>
            </div>

            {currentAward.winners[0] ? (
              <div className="space-y-4">
                {revealedRanks[1] ? (
                  <>
                    <div className="space-y-2">
                      <BoothSticker code={currentAward.winners[0].boothCode} size="regular" className="mx-auto mb-3 scale-125" />
                      <h3 className="font-(family-name:--font-display) text-2xl font-extrabold text-neutral-900 leading-tight">
                        {currentAward.winners[0].projectTitle}
                      </h3>
                      <p className="text-xs text-neutral-600 font-mono">
                        Table {currentAward.winners[0].tableNumber || "TBD"}, {currentAward.winners[0].category}
                      </p>
                      {currentAward.winners[0].teamMembers && (
                        <p className="text-xs text-neutral-700 font-medium">
                          {currentAward.winners[0].teamMembers}
                        </p>
                      )}
                    </div>
                    <div className="pt-3 border-t border-neutral-200">
                      <span className="font-mono tabular-nums text-lg font-extrabold text-neutral-900 border border-neutral-900 px-3 py-1 rounded">
                        {currentAward.winners[0].votes} {currentAward.winners[0].votes === 1 ? "Total Vote" : "Total Votes"}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="py-8 space-y-3">
                    <button
                      type="button"
                      onClick={() => toggleRank(1)}
                      className="px-6 py-3 border-2 border-(--spot) bg-(--spot) text-(--ink) hover:bg-(--spot-hover) rounded text-base font-bold min-h-[44px] flex items-center justify-center gap-2 mx-auto motion-safe:transition-all motion-safe:active:scale-[0.98] touch-manipulation select-none"
                    >
                      <Trophy className="w-4 h-4" />
                      <span>Reveal the winner</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-neutral-700 font-mono py-8">No qualifying votes</p>
            )}
          </div>

          {/* 3rd Place / 2nd Runner Up */}
          <div className="border border-neutral-300 rounded-lg p-6 bg-(--card) space-y-4 order-3 text-center">
            <div className="border-b border-neutral-200 pb-2">
              <p className="text-base font-bold text-neutral-900">3rd place</p>
            </div>

            {currentAward.winners[2] ? (
              <div className="space-y-3">
                {revealedRanks[3] ? (
                  <>
                    <div className="space-y-1">
                      <BoothSticker code={currentAward.winners[2].boothCode} size="regular" className="mx-auto mb-2" />
                      <h4 className="text-base font-bold text-neutral-900 leading-snug">
                        {currentAward.winners[2].projectTitle}
                      </h4>
                      <p className="text-xs text-neutral-600 font-mono">
                        Table {currentAward.winners[2].tableNumber || "TBD"}, {currentAward.winners[2].category}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-neutral-200">
                      <span className="font-mono tabular-nums text-sm font-bold text-neutral-900">
                        {currentAward.winners[2].votes} {currentAward.winners[2].votes === 1 ? "Vote" : "Votes"}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="py-6 space-y-2">
                    <button
                      type="button"
                      onClick={() => toggleRank(3)}
                      className="px-4 py-2 border border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-900 hover:text-white hover:border-neutral-900 rounded text-xs font-bold min-h-[44px] flex items-center justify-center gap-1.5 mx-auto transition-colors touch-manipulation select-none"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Reveal 3rd place</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-neutral-700 font-mono py-6">No qualifying votes</p>
            )}
          </div>
        </div>

        {/* Footer Ceremony Metadata */}
        <div className="pt-4 border-t border-neutral-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm text-neutral-600">
          <span>Computer Studies Department, University of Caloocan City</span>
          <span className="hidden md:inline">Left and right arrows change award. F toggles fullscreen.</span>
        </div>
      </div>
    </div>
  );
}
