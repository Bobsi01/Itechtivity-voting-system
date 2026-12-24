"use client";

import { useEffect, useState } from "react";
import { Shield, Lock, Unlock, RefreshCw, Trophy, Users, History, Edit2, Check, X, Pause, Play, Search, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import {
  subscribeToVoteEvents,
  subscribeToCardActivationEvents,
  subscribeToCardStatusEvents,
  subscribeToRegistrationEvents,
  subscribeToSystemConfigEvents,
  createResilientPoller,
  createTrailingThrottle,
} from "@/lib/appwrite/client";
import { toast } from "sonner";
import { BoothSticker } from "@/components/staff/booth-sticker";
import { ConfirmDialog, Panel, staffButton } from "@/components/staff/staff-ui";
import { matchesSearch } from "@/lib/ui/search";
import { rankByVotes } from "@/lib/awards/standings";
import { hasDuplicateTitles } from "@/lib/awards/titles";
import { describeApiError } from "@/lib/http/api-error";
import { staffFetch } from "@/lib/http/staff-fetch";
import { formatBuyerType } from "@/lib/utils/format";

interface AdminStatsData {
  config: {
    eventName: string;
    isAwardsLocked: boolean;
    isVotingOpen: boolean;
    maxAwards: number;
    isRegistrationOpen: boolean;
  };
  counts: {
    totalCards: number;
    activatedCards: number;
    totalVotes: number;
    voidedSoldCards: number;
  };
  demographics: Array<{
    buyerType: string;
    cardsBought: number;
    transactionsCount: number;
  }>;
  recentRegistrations?: Array<{
    id: string;
    buyerName: string;
    buyerType: string;
    studentNumber: string | null;
    program: string | null;
    yearAndSection: string | null;
    classFormat: string;
    affiliation: string | null;
    quantityBought: number;
    createdAt: string;
  }>;
  leaderboard: Array<{
    boothId: string;
    code: string;
    projectTitle: string;
    category: string;
    totalVotes: number;
    /** Votes per award ID; titles can change or repeat, IDs cannot. */
    awardCounts: Record<string, number>;
  }>;
  awards: Array<{
    id: string;
    slotNumber: number;
    title: string;
    voteCount: number;
  }>;
}

export function LiveLeaderboard() {

  const [boothSearch, setBoothSearch] = useState("");
  const [standingsPage, setStandingsPage] = useState(0);
  const [stats, setStats] = useState<AdminStatsData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [hasLoadError, setHasLoadError] = useState<boolean>(false);
  const [isUpdatingConfig, setIsUpdatingConfig] = useState<boolean>(false);
  const [isEditingAwards, setIsEditingAwards] = useState<boolean>(false);
  const [awardDrafts, setAwardDrafts] = useState<Record<number, string>>({});
  const [showFreezeConfirm, setShowFreezeConfirm] = useState<boolean>(false);
  const [showPauseRegistrationConfirm, setShowPauseRegistrationConfirm] = useState<boolean>(false);
  const [showLockConfirm, setShowLockConfirm] = useState<boolean>(false);

  // Background refreshes stay quiet; only a refresh the admin asked for reports a failure.
  const fetchStats = async (isRequested = false) => {

    setIsLoading(true);
    try {
      // The stats response carries the registration flag, so one request fills the dashboard.
      const res = await staffFetch("/api/admin/stats");
      const data = await res.json();

      if (res.ok && data.success) {
        setStats({
          ...data,
          config: {
            ...data.config,
            isRegistrationOpen: typeof data.config?.isRegistrationOpen === "boolean" ? data.config.isRegistrationOpen : true,
          },
        });
        setHasLoadError(false);
      } else {
        setHasLoadError(true);
        if (isRequested) {
          toast.error(describeApiError(res.status, data, "Could not refresh. Try again.", res.headers.get("Retry-After")));
        }
      }
    } catch (err) {
      console.warn("Failed to fetch administrative telemetry stats:", err);
      setHasLoadError(true);
      if (isRequested) toast.error("Could not refresh. Check your connection.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {

    // At peak every vote in the venue arrives here; a burst becomes at most one stats read
    // every 3 s instead of one per vote.
    const refresh = createTrailingThrottle(() => fetchStats(), 3000);
    refresh.schedule();

    const poller = createResilientPoller(() => fetchStats(), {
      initialIntervalMs: 5000,
      maxIntervalMs: 30000,
      backoffFactor: 1.5,
    });

    // Subscribe to real-time vote broadcasts via Appwrite Realtime
    const unsubscribeVotes = subscribeToVoteEvents((payload) => {
      toast.info(`Live Vote: ${payload.boothCode} received vote for ${payload.awardTitle}`);
      refresh.schedule();
      poller.reset();
    });

    // Subscribe to card batch activation broadcasts
    const unsubscribeCards = subscribeToCardActivationEvents((payload) => {
      toast.info(`Card Sync: ${payload.activatedCount} card(s) activated`);
      refresh.schedule();
      poller.reset();
    });

    const unsubscribeCardStatus = subscribeToCardStatusEvents(() => {
      refresh.schedule();
      poller.reset();
    });

    // A desk sale changes cards sold, demographics and recent registrations
    const unsubscribeRegistrations = subscribeToRegistrationEvents(() => {
      refresh.schedule();
      poller.reset();
    });

    // Subscribe to system config, voting freeze, and registration lifecycle broadcasts
    const unsubscribeConfig = subscribeToSystemConfigEvents((payload) => {
      setStats((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          config: {
            ...prev.config,
            isVotingOpen: payload.isVotingOpen,
            isAwardsLocked: payload.isAwardsLocked,
            isRegistrationOpen:
              typeof payload.isRegistrationOpen === "boolean"
                ? payload.isRegistrationOpen
                : prev.config.isRegistrationOpen,
          },
        };
      });
      const regStatus = payload.isRegistrationOpen ? "opened" : "paused";
      const voteStatus = payload.isVotingOpen ? "opened" : "frozen";
      toast.info(`Config Update: Voting ${voteStatus}, Registration ${regStatus}`);
      refresh.schedule();
      poller.reset();
    });

    poller.start();

    return () => {
      unsubscribeVotes();
      unsubscribeCards();
      unsubscribeCardStatus();
      unsubscribeRegistrations();
      unsubscribeConfig();
      poller.stop();
      refresh.cancel();
    };
  }, []);

  const handleStartEditAwards = () => {

    if (!stats || stats.config.isAwardsLocked) return;

    const initialDrafts: Record<number, string> = {};
    for (const award of stats.awards) {
      initialDrafts[award.slotNumber] = award.title;
    }

    setAwardDrafts(initialDrafts);
    setIsEditingAwards(true);
  };

  const saveConfig = async (
    change: Record<string, unknown>,
    fallback: string
  ): Promise<AdminStatsData["config"] | null> => {

    setIsUpdatingConfig(true);

    try {
      const res = await staffFetch("/api/admin/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        void fetchStats();
        return data.config;
      }

      toast.error(describeApiError(res.status, data, fallback, res.headers.get("Retry-After")));
    } catch (err) {
      console.warn("Failed to update event configuration:", err);
      toast.error(`${fallback} Check your connection.`);
    } finally {
      setIsUpdatingConfig(false);
    }

    return null;
  };

  const handleSaveAwardTitles = async () => {

    if (!stats) return;

    const awardUpdates = stats.awards.map((award) => ({
      slotNumber: award.slotNumber,
      title: (awardDrafts[award.slotNumber] ?? award.title).trim(),
    }));

    if (awardUpdates.some((item) => item.title.length < 2)) {
      toast.error("Each award slot title must be at least 2 characters.");
      return;
    }
    if (hasDuplicateTitles(awardUpdates.map((item) => item.title))) {
      toast.error("Two awards cannot have the same title.");
      return;
    }

    if (await saveConfig({ awardUpdates }, "Award titles were not saved. Try again.")) {
      toast.success("Award slot titles updated.");
      setIsEditingAwards(false);
    }
  };

  const handleToggleLockClick = () => {

    if (!stats) return;
    setShowLockConfirm(true);
  };

  const handleToggleLock = async () => {

    if (!stats) return;

    const config = await saveConfig(
      { isAwardsLocked: !stats.config.isAwardsLocked },
      "Award slots were not changed. Try again."
    );
    if (!config) return;

    if (config.isAwardsLocked) setIsEditingAwards(false);
    toast.success(config.isAwardsLocked ? "Award titles are locked." : "Award titles are unlocked.");
  };

  const executeToggleVoting = async () => {

    if (!stats) return;

    const config = await saveConfig(
      { isVotingOpen: !stats.config.isVotingOpen },
      "Voting was not changed. Try again."
    );
    if (config) toast.success(config.isVotingOpen ? "Voting is open." : "Voting is frozen.");
  };

  const handleToggleVotingClick = () => {

    if (!stats) return;
    setShowFreezeConfirm(true);
  };

  const executeToggleRegistration = async () => {

    if (!stats) return;

    const config = await saveConfig(
      { isRegistrationOpen: !stats.config.isRegistrationOpen },
      "Registration was not changed. Try again."
    );
    if (config) toast.success(config.isRegistrationOpen ? "Registration is open." : "Registration is paused.");
  };

  const handleToggleRegistrationClick = () => {

    if (!stats) return;
    setShowPauseRegistrationConfirm(true);
  };

  if (!stats && hasLoadError && !isLoading) {
    return (
      <div role="alert" className="space-y-3 rounded-md border border-neutral-300 p-6 text-center">
        <p className="text-sm text-neutral-900">Could not load the event statistics. Check your connection, then try again.</p>
        <button type="button" onClick={() => fetchStats(true)} className={`${staffButton.secondary} mx-auto`}>
          <RefreshCw aria-hidden="true" />
          <span>Try again</span>
        </button>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="space-y-6" aria-busy="true">
        <p role="status" className="sr-only">Loading event statistics</p>
        <div className="h-40 animate-pulse rounded-md border border-neutral-300 bg-neutral-100 motion-reduce:animate-none" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="h-20 animate-pulse rounded-md bg-neutral-100 motion-reduce:animate-none" />
          ))}
        </div>
      </div>
    );
  }

  const rankByBoothId = new Map(
    rankByVotes(stats.leaderboard, (booth) => booth.totalVotes, (booth) => booth.code).map(({ item, rank }) => [item.boothId, rank])
  );
  const filteredStandings = stats.leaderboard.filter((booth) => matchesSearch(`${booth.code} ${booth.projectTitle}`, boothSearch));
  const pageCount = Math.max(1, Math.ceil(filteredStandings.length / 10));
  const page = Math.min(standingsPage, pageCount - 1);
  const stubsUsedPercent = stats.counts.activatedCards > 0
    ? Math.round((stats.counts.totalVotes / (stats.counts.activatedCards * 6)) * 100)
    : 0;

  const controls = [
    {
      key: "registration",
      label: "Registration",
      state: stats.config.isRegistrationOpen ? "Open" : "Paused",
      detail: stats.config.isRegistrationOpen ? "Desks can sell and bind cards." : "Desks cannot bind cards.",
      actionLabel: stats.config.isRegistrationOpen ? "Pause" : "Open",
      actionIcon: stats.config.isRegistrationOpen ? Pause : Play,
      onClick: handleToggleRegistrationClick,
      isPrimary: false,
    },
    {
      key: "voting",
      label: "Voting",
      state: stats.config.isVotingOpen ? "Open" : "Frozen",
      detail: stats.config.isVotingOpen ? "Booths are accepting scans." : "Every booth scan is rejected.",
      actionLabel: stats.config.isVotingOpen ? "Freeze" : "Open voting",
      actionIcon: stats.config.isVotingOpen ? Pause : Play,
      onClick: handleToggleVotingClick,
      isPrimary: !stats.config.isVotingOpen,
    },
    {
      key: "awards",
      label: "Award slots",
      state: stats.config.isAwardsLocked ? "Locked" : "Editable",
      detail: stats.config.isAwardsLocked ? "Titles match the printed cards." : "Lock before printing cards.",
      actionLabel: stats.config.isAwardsLocked ? "Unlock" : "Lock",
      actionIcon: stats.config.isAwardsLocked ? Unlock : Lock,
      onClick: handleToggleLockClick,
      isPrimary: false,
    },
  ];

  return (
    <div className="space-y-6">
      <Panel
        title="Event controls"
        icon={Shield}
        actions={
          <button
            type="button"
            onClick={() => fetchStats(true)}
            disabled={isLoading}
            aria-label="Refresh statistics"
            title="Refresh statistics"
            className={staffButton.icon}
          >
            <RefreshCw aria-hidden="true" className={isLoading ? "animate-spin motion-reduce:animate-none" : ""} />
          </button>
        }
        flush
      >
        <ul className="grid divide-y divide-neutral-200 md:grid-cols-3 md:divide-x md:divide-y-0">
          {controls.map((control) => {
            const ActionIcon = control.actionIcon;
            return (
              <li key={control.key} className="flex items-center justify-between gap-3 px-4 py-3 md:flex-col md:items-start md:py-4">
                <div className="min-w-0">
                  <p className="text-sm text-neutral-700">{control.label}</p>
                  <p className="font-(family-name:--font-display) text-xl font-extrabold leading-tight text-neutral-900">
                    {control.state}
                  </p>
                  <p className="text-xs text-neutral-600">{control.detail}</p>
                </div>
                <button
                  type="button"
                  onClick={control.onClick}
                  disabled={isUpdatingConfig}
                  className={`${control.isPrimary ? staffButton.primary : staffButton.secondary} shrink-0`}
                >
                  <ActionIcon aria-hidden="true" />
                  <span>{control.actionLabel}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Panel>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Cards printed", value: stats.counts.totalCards },
          { label: "Cards sold", value: stats.counts.activatedCards },
          { label: "Votes scanned", value: stats.counts.totalVotes },
          { label: "Stubs used", value: `${stubsUsedPercent}%` },
        ].map((metric) => (
          <div key={metric.label} className="border-t-2 border-neutral-900 pt-3 pb-1">
            <dt className="text-sm text-neutral-700">{metric.label}</dt>
            <dd className="mt-1 select-text font-mono text-3xl font-semibold tabular-nums text-neutral-900">{metric.value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Panel
          title="Live standings"
          icon={Trophy}
          meta={`${stats.leaderboard.length} booths`}
          flush
        >
          <div className="p-3">
            <label htmlFor="leaderboard-booth-search" className="sr-only">Search standings</label>
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-500" />
              <input
                id="leaderboard-booth-search"
                name="boothSearch"
                type="search"
                value={boothSearch}
                onChange={(event) => { setBoothSearch(event.target.value); setStandingsPage(0); }}
                placeholder="Booth code or project"
                className="min-h-11 w-full rounded border border-neutral-300 bg-(--card) pl-9 pr-3 text-base placeholder:text-neutral-500"
              />
            </div>
            {filteredStandings.length === 0 && (
              <p role="status" className="pt-3 text-sm text-neutral-700">No booth matches that search.</p>
            )}
          </div>
          <ol className="divide-y divide-neutral-200 border-t border-neutral-200">
            {filteredStandings.slice(page * 10, (page + 1) * 10).map((booth) => (
              <li key={booth.boothId} className="flex items-center justify-between gap-3 px-3 py-3 sm:px-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span className="w-6 shrink-0 select-text text-right font-mono text-sm font-semibold tabular-nums text-neutral-600">
                    {rankByBoothId.get(booth.boothId)}
                  </span>
                  <BoothSticker code={booth.code} />
                  <div className="min-w-0 flex-1">
                    <p className="break-words select-text text-sm font-semibold text-neutral-900">{booth.projectTitle}</p>
                    <p className="break-words select-text text-xs text-neutral-600">{booth.category}</p>
                    {Object.keys(booth.awardCounts).length > 0 && (
                      <details className="group mt-1">
                        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-xs font-semibold text-neutral-700 [&::-webkit-details-marker]:hidden">
                          By award
                          <ChevronDown aria-hidden="true" className="size-3.5 transition-transform group-open:rotate-180" />
                        </summary>
                        <ul className="mt-1 space-y-0.5 font-mono text-xs tabular-nums text-neutral-700">
                          {stats.awards.filter((award) => booth.awardCounts[award.id]).map((award) => (
                            <li key={award.id} className="flex justify-between gap-3 select-text">
                              <span className="break-words">{award.title}</span>
                              <span>{booth.awardCounts[award.id]}</span>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>
                <span className="shrink-0 select-text font-mono text-xl font-bold tabular-nums text-neutral-900">
                  {booth.totalVotes}
                </span>
              </li>
            ))}
          </ol>
          {pageCount > 1 && (
            <div className="flex items-center justify-between gap-2 border-t border-neutral-200 p-3 text-sm">
              <button
                type="button"
                aria-label="Previous standings page"
                disabled={page === 0}
                onClick={() => setStandingsPage(page - 1)}
                className={staffButton.secondary}
              >
                <ChevronLeft aria-hidden="true" />
                <span className="hidden sm:inline">Previous</span>
              </button>
              <span className="font-mono tabular-nums text-neutral-700">Page {page + 1} of {pageCount}</span>
              <button
                type="button"
                aria-label="Next standings page"
                disabled={page + 1 >= pageCount}
                onClick={() => setStandingsPage(page + 1)}
                className={staffButton.secondary}
              >
                <span className="hidden sm:inline">Next</span>
                <ChevronRight aria-hidden="true" />
              </button>
            </div>
          )}
        </Panel>

        <div className="space-y-6">
          {stats.awards && stats.awards.length > 0 && (
            <Panel
              title="Award slots"
              icon={Trophy}
              meta={stats.config.isAwardsLocked ? "Locked" : "Editable"}
              actions={
                !stats.config.isAwardsLocked && !isEditingAwards ? (
                  <button type="button" onClick={handleStartEditAwards} className={staffButton.secondary}>
                    <Edit2 aria-hidden="true" />
                    <span>Edit titles</span>
                  </button>
                ) : undefined
              }
            >
              <ol className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {stats.awards.map((award) => (
                  <li key={award.id} className="flex flex-col justify-between gap-2 rounded border-[1.5px] border-dashed border-neutral-300 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-(family-name:--font-display) text-lg font-extrabold leading-none text-neutral-900">
                        {award.slotNumber}
                      </span>
                      <span className="shrink-0 select-text font-mono text-xs font-bold tabular-nums text-neutral-900">
                        {award.voteCount} {award.voteCount === 1 ? "vote" : "votes"}
                      </span>
                    </div>
                    {isEditingAwards && !stats.config.isAwardsLocked ? (
                      <input
                        id={`award-slot-title-${award.slotNumber}`}
                        name={`awardSlotTitle${award.slotNumber}`}
                        type="text"
                        value={awardDrafts[award.slotNumber] ?? award.title}
                        onChange={(event) =>
                          setAwardDrafts((prev) => ({ ...prev, [award.slotNumber]: event.target.value }))
                        }
                        maxLength={60}
                        aria-label={`Slot ${award.slotNumber} award title`}
                        className="min-h-11 w-full rounded border border-neutral-300 bg-(--card) px-3 py-2 text-base font-medium text-neutral-900 focus:border-neutral-900 focus:outline-none"
                      />
                    ) : (
                      <p className="break-words select-text text-sm font-semibold text-neutral-900">{award.title}</p>
                    )}
                  </li>
                ))}
              </ol>
              {isEditingAwards && !stats.config.isAwardsLocked && (
                <div className="mt-3 flex flex-col-reverse gap-2 border-t border-neutral-200 pt-3 sm:flex-row sm:justify-end">
                  <button type="button" onClick={() => setIsEditingAwards(false)} disabled={isUpdatingConfig} className={staffButton.secondary}>
                    <X aria-hidden="true" />
                    <span>Cancel</span>
                  </button>
                  <button type="button" onClick={handleSaveAwardTitles} disabled={isUpdatingConfig} className={staffButton.ink}>
                    <Check aria-hidden="true" />
                    <span>Save titles</span>
                  </button>
                </div>
              )}
            </Panel>
          )}

          <Panel title="Attendance" icon={Users}>
            <div className="space-y-4">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                {stats.demographics.map((demo) => (
                  <div key={demo.buyerType} className="border-l-2 border-neutral-300 pl-3">
                    <dt className="text-xs text-neutral-600">{formatBuyerType(demo.buyerType)}</dt>
                    <dd className="select-text font-mono text-base font-bold tabular-nums text-neutral-900">
                      {demo.cardsBought} {demo.cardsBought === 1 ? "card" : "cards"}
                    </dd>
                    <dd className="text-xs text-neutral-600">
                      {demo.transactionsCount} {demo.transactionsCount === 1 ? "sale" : "sales"}
                    </dd>
                  </div>
                ))}
              </dl>

              {stats.counts.voidedSoldCards > 0 && (
                <p className="text-sm text-neutral-700">
                  {stats.counts.voidedSoldCards === 1
                    ? "Attendance still includes 1 voided card, and money does until it is refunded. Cards sold leaves it out."
                    : `Attendance still includes ${stats.counts.voidedSoldCards} voided cards, and money does until they are refunded. Cards sold leaves them out.`}
                </p>
              )}

              {stats.recentRegistrations && stats.recentRegistrations.length > 0 && (
                <details className="group border-t border-neutral-200 pt-3">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-neutral-900 [&::-webkit-details-marker]:hidden">
                    <span className="flex items-center gap-2">
                      <History aria-hidden="true" className="size-4 text-neutral-700" />
                      {stats.recentRegistrations.length === 1
                        ? "Latest registration"
                        : `Latest ${stats.recentRegistrations.length} registrations`}
                    </span>
                    <ChevronDown aria-hidden="true" className="size-4 text-neutral-700 transition-transform group-open:rotate-180" />
                  </summary>
                  <ul className="mt-1 max-h-72 divide-y divide-neutral-200 overflow-y-auto">
                    {stats.recentRegistrations.map((log) => (
                      <li key={log.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="break-words select-text text-sm font-semibold text-neutral-900">{log.buyerName}</p>
                          <p className="truncate select-text text-xs text-neutral-600">
                            {[
                              formatBuyerType(log.buyerType),
                              log.classFormat && log.classFormat !== "N/A" ? log.classFormat : null,
                              log.studentNumber,
                            ].filter(Boolean).join(", ")}
                          </p>
                        </div>
                        <span className="shrink-0 select-text font-mono text-sm font-bold tabular-nums text-neutral-900">
                          {log.quantityBought} {log.quantityBought === 1 ? "card" : "cards"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </Panel>
        </div>
      </div>

      <ConfirmDialog
        isOpen={showLockConfirm}
        title={stats.config.isAwardsLocked ? "Unlock the award slots?" : "Lock the award slots?"}
        body={
          stats.config.isAwardsLocked
            ? "Admins can edit the six award titles again. Cards already printed keep the old titles, so only unlock to fix a mistake."
            : "The six award titles are frozen for card printing and the stage presentation. You can unlock them later."
        }
        confirmLabel={stats.config.isAwardsLocked ? "Unlock award slots" : "Lock award slots"}
        isBusy={isUpdatingConfig}
        onCancel={() => setShowLockConfirm(false)}
        onConfirm={() => {
          setShowLockConfirm(false);
          void handleToggleLock();
        }}
      />
      <ConfirmDialog
        isOpen={showFreezeConfirm}
        title={stats.config.isVotingOpen ? "Freeze voting at every booth?" : "Open voting at every booth?"}
        body={
          stats.config.isVotingOpen
            ? "All booth scans across the venue stop immediately until you open voting again."
            : "Every booth can start recording votes from activated cards right away."
        }
        confirmLabel={stats.config.isVotingOpen ? "Freeze voting" : "Open voting"}
        isBusy={isUpdatingConfig}
        onCancel={() => setShowFreezeConfirm(false)}
        onConfirm={() => {
          setShowFreezeConfirm(false);
          void executeToggleVoting();
        }}
      />
      <ConfirmDialog
        isOpen={showPauseRegistrationConfirm}
        title={stats.config.isRegistrationOpen ? "Pause registration?" : "Open registration?"}
        body={
          stats.config.isRegistrationOpen
            ? "Desks cannot bind or activate cards while registration is paused. Cards already activated stay valid for voting."
            : "Every registration desk can sell and activate cards right away."
        }
        confirmLabel={stats.config.isRegistrationOpen ? "Pause registration" : "Open registration"}
        isBusy={isUpdatingConfig}
        onCancel={() => setShowPauseRegistrationConfirm(false)}
        onConfirm={() => {
          setShowPauseRegistrationConfirm(false);
          void executeToggleRegistration();
        }}
      />
    </div>
  );
}
