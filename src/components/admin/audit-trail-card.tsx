"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  FileText,
  Search,
  RefreshCw,
  Download,
  X,
  User,
  ChevronLeft,
  ChevronRight,
  Copy,
} from "lucide-react";
import { staffButton } from "@/components/staff/staff-ui";
import { describeApiError } from "@/lib/http/api-error";
import { staffFetch } from "@/lib/http/staff-fetch";
import { toast } from "sonner";
import { getShortSummary } from "@/lib/audit/short-summary";
import { subscribeToAuditEvents, subscribeToVoteEvents, createResilientPoller, createTrailingThrottle } from "@/lib/appwrite/client";

export interface AuditLogItem {
  id: string;
  action: string;
  resource: string;
  summary: string;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  ipAddress: string;
  createdAt: string;
  details: unknown;
}

function formatTimestampCompact(dateString: string): string {

  try {
    const date = new Date(dateString);
    return date.toLocaleString([], {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dateString;
  }
}

export function AuditTrailCard() {

  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // Filters
  const [search, setSearch] = useState("");
  const [resourceFilter, setResourceFilter] = useState("ALL");
  const [roleFilter, setRoleFilter] = useState("ALL");

  // Selected Log for Details Pane
  const [selectedLog, setSelectedLog] = useState<AuditLogItem | null>(null);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const lastOpenedLogIdRef = useRef<string | null>(null);

  const fetchLogs = useCallback(async () => {

    setIsLoading(true);
    try {
      const query = new URLSearchParams({
        page: page.toString(),
        limit: "20",
        resource: resourceFilter,
        actorRole: roleFilter,
        search,
      });

      const res = await staffFetch(`/api/admin/audit-logs?${query.toString()}`);
      const data = await res.json();

      if (res.ok && data.success) {
        setLogs(data.logs);
        setTotalPages(data.pagination.totalPages);
        setTotalCount(data.pagination.totalCount);
      } else {
        toast.error(describeApiError(res.status, data, "Could not load the audit trail. Try again.", res.headers.get("Retry-After")));
      }
    } catch {
      toast.error("Network error loading audit trail");
    } finally {
      setIsLoading(false);
    }
  }, [page, resourceFilter, roleFilter, search]);

  useEffect(() => {
    // Busy desks emit several audit events a second; refresh the page at most every 5 s.
    const refresh = createTrailingThrottle(fetchLogs, 5000);
    refresh.schedule();

    const poller = createResilientPoller(() => fetchLogs(), {
      initialIntervalMs: 15000,
      maxIntervalMs: 60000,
      backoffFactor: 1.5,
    });

    const unsubscribe = subscribeToAuditEvents((payload) => {
      toast.info(`Audit Log: ${payload.action} on ${payload.resource}`);
      refresh.schedule();
      poller.reset();
    });

    // Votes are audited in the same transaction but no longer broadcast a separate audit
    // event, so a vote event is the signal that new VOTING rows exist.
    const unsubscribeVotes = subscribeToVoteEvents(() => {
      refresh.schedule();
    });

    poller.start();

    return () => {
      unsubscribe();
      unsubscribeVotes();
      poller.stop();
      refresh.cancel();
    };
  }, [fetchLogs]);

  const handleExportAuditCsv = () => {

    window.open("/api/admin/export?type=audit", "_blank");
  };

  const handleCopyJson = async () => {

    if (!selectedLog) {
      return;
    }

    try {
      await navigator.clipboard.writeText(JSON.stringify(selectedLog.details, null, 2));
      toast.success("Payload copied to clipboard");
    } catch {
      toast.error("Failed to copy payload to clipboard");
    }
  };

  const handleSearchChange = (value: string) => {

    setSearch(value);
    setPage(1);
    setSelectedLog(null);
  };

  const handleResourceFilterChange = (value: string) => {

    setResourceFilter(value);
    setPage(1);
    setSelectedLog(null);
  };

  const handleRoleFilterChange = (value: string) => {

    setRoleFilter(value);
    setPage(1);
    setSelectedLog(null);
  };

  const handlePageChange = (newPage: number) => {

    setPage(newPage);
    setSelectedLog(null);
  };

  const getResourceLabel = (resource: string) => {

    switch (resource) {
      case "AUTH":
        return "Authentication";
      case "REGISTRATION":
        return "Registration & Sales";
      case "VOTING":
        return "Voting & Scans";
      case "PRODUCTION":
        return "Production Batches";
      case "SYSTEM_CONFIG":
        return "System Governance";
      case "CARDS":
        return "Card Management";
      case "BOOTHS":
        return "Booth Setup";
      case "PROGRAMS":
        return "Degree Programs";
      case "REPORTS":
        return "Certified Reports";
      default:
        return resource;
    }
  };

  // On phones the detail replaces the list, so move focus with it and back again.
  const selectedLogId = selectedLog?.id ?? null;
  useEffect(() => {
    if (selectedLogId) {
      lastOpenedLogIdRef.current = selectedLogId;
      detailHeadingRef.current?.focus();
      return;
    }
    const previousId = lastOpenedLogIdRef.current;
    if (previousId) {
      document.querySelector<HTMLButtonElement>(`[data-log-id="${CSS.escape(previousId)}"]`)?.focus();
    }
  }, [selectedLogId]);

  return (
    <div className="border border-neutral-300 rounded-lg p-5 space-y-5 bg-white">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-300 pb-4">
        <div className="flex items-center gap-3">
          <FileText className="w-5 h-5 text-neutral-800 flex-shrink-0" strokeWidth={1.75} />
          <div>
            <h2 className="font-(family-name:--font-display) text-lg font-extrabold leading-tight text-neutral-900">
              Audit trail
            </h2>
            <p className="text-sm text-neutral-600">
              Every sign-in, sale, vote, and staff change, newest first.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={fetchLogs}
            disabled={isLoading}
            className={staffButton.icon}
            aria-label="Refresh audit trail"
            title="Refresh audit trail"
          >
            <RefreshCw aria-hidden="true" className={isLoading ? "animate-spin motion-reduce:animate-none" : ""} />
          </button>
          <button type="button" onClick={handleExportAuditCsv} className={staffButton.secondary}>
            <Download aria-hidden="true" />
            <span>CSV</span>
            <span className="sr-only">: download the audit trail</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
        {/* Search Input */}
        <div className="sm:col-span-6 relative">
          <label htmlFor="audit-search-input" className="sr-only">
            Search audit trail
          </label>
          <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="audit-search-input"
            name="auditSearch"
            type="text"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Serial, booth, or person"
            className="w-full pl-9 pr-3 py-2.5 font-mono text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px]"
          />
        </div>

        {/* Category Filter */}
        <div className="sm:col-span-3">
          <label htmlFor="audit-resource-filter" className="sr-only">
            Filter by Category
          </label>
          <select
            id="audit-resource-filter"
            name="auditResourceFilter"
            value={resourceFilter}
            onChange={(e) => handleResourceFilterChange(e.target.value)}
            className="w-full px-3 py-2.5 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] bg-(--card)"
          >
            <option value="ALL">All events</option>
            <option value="AUTH">Sign-ins</option>
            <option value="REGISTRATION">Registration</option>
            <option value="VOTING">Votes</option>
            <option value="PRODUCTION">Print batches</option>
            <option value="SYSTEM_CONFIG">Event settings</option>
            <option value="CARDS">Card voids</option>
            <option value="BOOTHS">Booths</option>
            <option value="PROGRAMS">Programs</option>
            <option value="REPORTS">Exports</option>
          </select>
        </div>

        {/* Role Filter */}
        <div className="sm:col-span-3">
          <label htmlFor="audit-role-filter" className="sr-only">
            Filter by Actor Role
          </label>
          <select
            id="audit-role-filter"
            name="auditRoleFilter"
            value={roleFilter}
            onChange={(e) => handleRoleFilterChange(e.target.value)}
            className="w-full px-3 py-2.5 text-base border border-neutral-300 rounded focus:border-neutral-900 focus:outline-none min-h-[44px] bg-(--card)"
          >
            <option value="ALL">All roles</option>
            <option value="ADMIN">Admin</option>
            <option value="REGISTRATION">Registration desk</option>
            <option value="EXHIBITOR">Exhibitors</option>
            <option value="PRODUCTION">Production</option>
          </select>
        </div>
      </div>

      {/* Master-Detail Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column: Compact Log Feed & Pagination */}
        <div
          className={`lg:col-span-6 xl:col-span-5 flex flex-col gap-2 ${
            selectedLog !== null ? "hidden lg:flex" : "flex"
          }`}
        >
          {/* Metadata Counter Bar */}
          <div className="flex items-center justify-between text-xs font-mono tabular-nums text-neutral-700 px-0.5">
            <span>Showing {logs.length} of {totalCount} Events</span>
          </div>

          {/* Compact List Container */}
          <div className="border border-neutral-300 rounded-lg overflow-hidden bg-white flex flex-col">
            {logs.length === 0 ? (
              <div className="p-8 text-center text-xs font-mono text-neutral-600 space-y-1 my-auto">
                <p className="font-semibold text-neutral-800">No audit log records found</p>
                <p>Try modifying your search query or selecting &quot;All events&quot;.</p>
              </div>
            ) : (
              <div className="divide-y divide-neutral-200">
                {logs.map((log) => {
                  const isSelected = selectedLog?.id === log.id;
                  return (
                    <button
                      key={log.id}
                      data-log-id={log.id}
                      type="button"
                      onClick={() => setSelectedLog(log)}
                      aria-pressed={isSelected}
                      className={`w-full text-left px-3 py-2.5 transition-colors touch-manipulation flex flex-col justify-center gap-1 border-l-4 min-h-[44px] ${
                        isSelected
                          ? "border-l-neutral-900 bg-neutral-100/70"
                          : "border-l-transparent hover:bg-neutral-50"
                      }`}
                    >
                      {/* Row 1: Action + Category + Timestamp */}
                      <div className="flex flex-col gap-0.5 sm:flex-row sm:items-start sm:justify-between sm:gap-2 w-full text-xs">
                        <span className="min-w-0 text-sm font-semibold text-neutral-900 [overflow-wrap:anywhere]">
                          {getShortSummary(log)}
                        </span>
                        <span className="font-mono tabular-nums text-xs text-neutral-700 whitespace-nowrap flex-shrink-0">
                          {formatTimestampCompact(log.createdAt)}
                        </span>
                      </div>

                      {/* Row 2: Human-readable summary (distilled compact headline) */}
                      <p className="w-full break-words text-xs text-neutral-600">
                        {getResourceLabel(log.resource)}, <span className="font-mono">{log.action}</span>
                      </p>

                      {/* Row 3: Actor Name + Role */}
                      <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-neutral-700">
                        <User className="w-3 h-3 text-neutral-700 flex-shrink-0" />
                        <span className="text-neutral-800 font-medium [overflow-wrap:anywhere]">{log.actorName}</span>
                        <span>({log.actorRole})</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="border-t border-neutral-200 px-3 py-2 flex items-center justify-between bg-white text-xs flex-shrink-0">
                <button
                  type="button"
                  onClick={() => handlePageChange(Math.max(1, page - 1))}
                  disabled={page <= 1 || isLoading}
                  className="px-2.5 py-1.5 border border-neutral-300 bg-white text-neutral-900 hover:border-neutral-900 rounded text-xs font-semibold disabled:opacity-40 transition-colors min-h-[44px] flex items-center gap-1 touch-manipulation select-none"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>

                <span className="text-xs font-mono tabular-nums text-neutral-700">
                  Page <strong>{page}</strong> of <strong>{totalPages}</strong>
                </span>

                <button
                  type="button"
                  onClick={() => handlePageChange(Math.min(totalPages, page + 1))}
                  disabled={page >= totalPages || isLoading}
                  className="px-2.5 py-1.5 border border-neutral-300 bg-white text-neutral-900 hover:border-neutral-900 rounded text-xs font-semibold disabled:opacity-40 transition-colors min-h-[44px] flex items-center gap-1 touch-manipulation select-none"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Event Details & Technical Inspector */}
        <div
          className={`lg:col-span-6 xl:col-span-7 ${
            selectedLog !== null ? "block" : "hidden lg:block"
          }`}
        >
          {selectedLog ? (
            <div className="border border-neutral-300 rounded-lg p-4 sm:p-5 bg-white flex flex-col justify-between">
              {/* Header */}
              <div className="space-y-1 border-b border-neutral-200 pb-3 flex-shrink-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    {/* Mobile Back Button */}
                    <button
                      type="button"
                      onClick={() => setSelectedLog(null)}
                      className="lg:hidden flex items-center gap-1 text-xs font-semibold text-neutral-700 hover:text-neutral-900 pb-1 touch-manipulation min-h-[44px]"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>Back to list</span>
                    </button>

                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold border border-neutral-900 px-2 py-0.5 rounded text-neutral-900 select-text">
                        {selectedLog.action}
                      </span>
                      <span className="font-mono text-xs border border-neutral-300 px-2 py-0.5 rounded text-neutral-700">
                        {getResourceLabel(selectedLog.resource)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <button
                      type="button"
                      onClick={handleCopyJson}
                      className="p-2 border border-neutral-300 hover:border-neutral-900 rounded text-neutral-700 hover:text-neutral-900 min-h-[44px] min-w-[44px] flex items-center justify-center transition-colors touch-manipulation select-none"
                      title="Copy payload JSON"
                      aria-label="Copy payload JSON"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedLog(null)}
                      className="p-2 border border-neutral-300 hover:border-neutral-900 rounded text-neutral-700 hover:text-neutral-900 min-h-[44px] min-w-[44px] flex items-center justify-center transition-colors touch-manipulation select-none"
                      title="Close details"
                      aria-label="Close details"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {/* Full width, so an account email fits on one line on a phone */}
                <h3 ref={detailHeadingRef} tabIndex={-1} className="break-words text-base font-semibold text-neutral-900 focus:outline-none">
                  {getShortSummary(selectedLog)}
                </h3>
              </div>

              {/* Inspector Body */}
              <div className="py-3 space-y-3.5">
                {/* Event Narrative Summary */}
                <div className="space-y-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-neutral-700 font-mono block">
                    Event Summary
                  </span>
                  <p className="text-xs text-neutral-900 font-medium select-text border border-neutral-300 p-2.5 rounded bg-white leading-relaxed">
                    {selectedLog.summary}
                  </p>
                </div>

                {/* Actor & Metadata Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-mono border border-neutral-200 p-3 rounded">
                  <div>
                    <span className="text-neutral-700 block">Actor:</span>
                    <strong className="text-neutral-900 select-text">{selectedLog.actorName}</strong>
                  </div>
                  <div>
                    <span className="text-neutral-700 block">Role:</span>
                    <strong className="text-neutral-900 select-text">{selectedLog.actorRole}</strong>
                  </div>
                  <div>
                    <span className="text-neutral-700 block">Email:</span>
                    <strong className="text-neutral-900 select-text">{selectedLog.actorEmail}</strong>
                  </div>
                  <div>
                    <span className="text-neutral-700 block">IP Address:</span>
                    <strong className="text-neutral-900 select-text">{selectedLog.ipAddress}</strong>
                  </div>
                  <div>
                    <span className="text-neutral-700 block">Timestamp:</span>
                    <strong className="text-neutral-900 tabular-nums select-text">
                      {new Date(selectedLog.createdAt).toLocaleString([], {
                        month: "short",
                        day: "2-digit",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </strong>
                  </div>
                  <div>
                    <span className="text-neutral-700 block">Log ID:</span>
                    <strong className="text-neutral-900 select-text break-all">{selectedLog.id}</strong>
                  </div>
                </div>

                {/* Technical JSON Payload */}
                <div className="space-y-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-neutral-700 font-mono block">
                    Complete Technical Payload (JSON)
                  </span>
                  <pre className="font-mono text-xs border border-neutral-300 p-3 rounded bg-white overflow-x-auto whitespace-pre-wrap break-all select-text">
                    {JSON.stringify(selectedLog.details, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          ) : (
            <div className="border border-neutral-300 border-dashed rounded-lg p-6 bg-white flex flex-col items-center justify-center text-center min-h-[320px] space-y-3">
              <FileText className="w-10 h-10 text-neutral-600 stroke-1" />
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-neutral-900">
                  No Audit Event Selected
                </h3>
                <p className="text-xs text-neutral-700 max-w-xs font-mono">
                  Select an event from the activity list on the left to inspect its complete details, actor metadata, and payload.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
