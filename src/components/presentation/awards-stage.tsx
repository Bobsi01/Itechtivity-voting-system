"use client";

import { useCallback, useState, useEffect, useRef } from "react";
import Link from "next/link";
import { Trophy, Maximize, Minimize, ArrowLeft, Eye, EyeOff } from "lucide-react";
import {
  subscribeToVoteEvents,
  subscribeToCardStatusEvents,
  subscribeToSystemConfigEvents,
  createResilientPoller,
  createTrailingThrottle,
} from "@/lib/appwrite/client";
import { podiumPlaces, rankByVotes } from "@/lib/awards/standings";
import { staffFetch } from "@/lib/http/staff-fetch";
import { scrollNeededToShow } from "@/lib/ui/tab-strip";
import { Wordmark } from "@/components/public/wordmark";
import { PodiumPlace, type StageBooth } from "@/components/presentation/podium-place";

export interface StageAwardData {
  id: string;
  slotNumber: number;
  title: string;
  description: string | null;
  /** Every booth with at least one vote for this award, in any order. */
  booths: StageBooth[];
}

interface AwardsStageProps {
  awards: StageAwardData[];
  initialVotingOpen: boolean;
}

interface StatsApiResponse {
  success: boolean;
  config?: { isVotingOpen: boolean };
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

export function AwardsStage({ awards, initialVotingOpen }: AwardsStageProps) {

  const [stageAwards, setStageAwards] = useState<StageAwardData[]>(awards);
  const [selectedSlot, setSelectedSlot] = useState<number>(awards[0]?.slotNumber ?? 1);
  const [revealedRanks, setRevealedRanks] = useState<Record<number, boolean>>({});
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isVotingOpen, setIsVotingOpen] = useState<boolean>(initialVotingOpen);
  const tabStripRef = useRef<HTMLDivElement>(null);

  const currentAward = stageAwards.find((a) => a.slotNumber === selectedSlot) || stageAwards[0];
  const places = podiumPlaces(
    rankByVotes(currentAward?.booths ?? [], (booth) => booth.votes, (booth) => booth.boothCode)
  );
  const revealableRanks = places.filter((place) => place.entries.length > 0 || place.isSkipped).map((place) => place.rank);
  const isAllRevealed = (revealableRanks.length > 0 ? revealableRanks : [1, 2, 3]).every((rank) => revealedRanks[rank]);

  useEffect(() => {

    const fetchLatestStats = async () => {

      try {
        const res = await staffFetch("/api/admin/stats");
        if (!res.ok) return;
        const data: StatsApiResponse = await res.json();
        const leaderboard = data.leaderboard;
        if (!data.success || !Array.isArray(leaderboard)) return;

        if (data.config) setIsVotingOpen(data.config.isVotingOpen);

        setStageAwards((prevAwards) => prevAwards.map((award) => ({
          ...award,
          booths: leaderboard
            .map((booth) => ({
              boothCode: booth.code,
              projectTitle: booth.projectTitle,
              category: booth.category,
              tableNumber: booth.tableNumber ?? null,
              teamMembers: booth.teamMembers ?? null,
              votes: booth.awardCounts[award.id] ?? 0,
            }))
            .filter((booth) => booth.votes > 0),
        })));
      } catch (err) {
        console.warn("AwardsStage polling fallback error:", err);
      }
    };

    const poller = createResilientPoller(fetchLatestStats, {
      initialIntervalMs: 5000,
      maxIntervalMs: 30000,
      backoffFactor: 1.5,
    });

    // A vote event names one booth, which is not enough to know about ties, so read the full
    // standings instead; a burst of votes becomes one read every 3 s.
    const refresh = createTrailingThrottle(fetchLatestStats, 3000);
    const unsubscribe = subscribeToVoteEvents(() => {
      refresh.schedule();
      poller.reset();
    });
    const unsubscribeCardStatus = subscribeToCardStatusEvents(() => {
      refresh.schedule();
      poller.reset();
    });

    const unsubscribeConfig = subscribeToSystemConfigEvents((payload) => {
      setIsVotingOpen(payload.isVotingOpen);
      refresh.schedule();
      poller.reset();
    });

    poller.start();

    return () => {
      unsubscribe();
      unsubscribeCardStatus();
      unsubscribeConfig();
      poller.stop();
      refresh.cancel();
    };
  }, []);

  useEffect(() => {

    const strip = tabStripRef.current;
    const tab = strip?.querySelector('[aria-current="true"]');
    if (!strip || !tab) return;
    strip.scrollLeft += scrollNeededToShow(strip.getBoundingClientRect(), tab.getBoundingClientRect());
  }, [selectedSlot]);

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

  const revealRank = (rank: number) => {

    setRevealedRanks((prev) => ({ ...prev, [rank]: true }));
  };

  if (!currentAward) {
    return (
      <div className="p-12 text-center text-sm font-mono border border-neutral-300 rounded-lg">
        No active awards configured for stage presentation.
      </div>
    );
  }

  return (
    <div className="min-h-[80dvh] flex flex-col justify-between space-y-8 stage-short:space-y-4">
      {/* Top Ceremony Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-300 pb-4">
        <div className="flex items-center gap-3">
          <Link
            href="/admin"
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

      {isVotingOpen && (
        <p role="status" className="rounded border-2 border-neutral-900 p-3 text-center text-base font-bold text-neutral-900 lg:text-xl">
          Voting is still open, so these results can still change. Freeze voting on the Admin page before you announce winners.
        </p>
      )}

      {/* Award Category Selector Bar: scrollable compact labels on mobile, full titles on desktop */}
      <div ref={tabStripRef} className="-mx-1.5 flex overflow-x-auto sm:flex-wrap items-center gap-2 p-1.5">
        {stageAwards.map((award) => (
          <button
            key={award.id}
            type="button"
            aria-label={`Slot ${award.slotNumber}: ${award.title}`}
            aria-current={selectedSlot === award.slotNumber}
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
      <div className="space-y-8 stage-short:space-y-4 flex-1 flex flex-col justify-between">
        <div className="text-center space-y-3 border-b-2 border-dashed border-neutral-900 pb-6 stage-short:flex stage-short:flex-wrap stage-short:items-center stage-short:justify-center stage-short:gap-x-5 stage-short:space-y-0 stage-short:pb-3">
          <p className="font-(family-name:--font-display) text-6xl sm:text-7xl stage-short:text-5xl font-black leading-none text-neutral-900" aria-hidden="true">
            {currentAward.slotNumber}
          </p>
          <h2 className="font-(family-name:--font-display) text-3xl sm:text-5xl font-extrabold leading-tight text-neutral-900">
            {currentAward.title}
          </h2>
          <p className="text-base text-neutral-700 max-w-xl mx-auto stage-short:max-w-none stage-short:basis-full stage-tiny:hidden">
            {currentAward.description || "Official Capstone Award presented by the University of Caloocan City."}
          </p>
        </div>

        {/* Podium Layout: Mobile 1st -> 2nd -> 3rd; Desktop 2nd | 1st | 3rd */}
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] gap-6 items-end">
          {places.map((place) => (
            <PodiumPlace
              key={place.rank}
              place={place}
              isRevealed={Boolean(revealedRanks[place.rank])}
              onReveal={() => revealRank(place.rank)}
            />
          ))}
        </div>

        {/* Footer Ceremony Metadata */}
        <div className="pt-4 border-t border-neutral-200 flex stage-tiny:hidden flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm text-neutral-600">
          <span>Computer Studies Department, University of Caloocan City</span>
          <span className="hidden md:inline">Left and right arrows change award. F toggles fullscreen.</span>
        </div>
      </div>
    </div>
  );
}
