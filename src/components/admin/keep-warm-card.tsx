'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, Clock, Cpu, Power } from 'lucide-react';

interface KeepWarmState {
  keepWarmEnabled: boolean;
  keepWarmActiveSpec: string;
  keepWarmIdleSpec: string;
  keepWarmExpiresAt: string | null;
  keepWarmLastPingAt: string | null;
  keepWarmLastLatencyMs: number | null;
  liveRuntimeSpecification: string | null;
  siteScopeError?: string | null;
}

type KeepWarmAction = 'enable' | 'extend' | 'disable';

function formatCountdown(expiresAt: string | null, nowMs: number): string {

  if (!expiresAt) {
    return 'Not scheduled';
  }

  const targetMs = Date.parse(expiresAt);
  if (!Number.isFinite(targetMs)) {
    return 'Invalid timestamp';
  }

  const remainingMs = targetMs - nowMs;
  if (remainingMs <= 0) {
    return 'Expiring soon';
  }

  const totalSeconds = Math.floor(remainingMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return `${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
}

function formatLastPingTime(lastPingAt: string | null): string {

  if (!lastPingAt) {
    return 'Never';
  }

  const parsedMs = Date.parse(lastPingAt);
  if (!Number.isFinite(parsedMs)) {
    return 'Unknown';
  }

  return new Date(parsedMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function KeepWarmCard() {

  const [state, setState] = useState<KeepWarmState | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [pendingAction, setPendingAction] = useState<KeepWarmAction | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const fetchStatus = useCallback(async () => {

    try {
      const response = await fetch('/api/admin/keep-warm', {
        method: 'GET',
        cache: 'no-store',
      });
      const data = (await response.json()) as KeepWarmState & {
        success?: boolean;
        error?: string;
      };

      if (!response.ok || !data.success) {
        setErrorMessage(data.error || 'Unable to load Event Performance Mode status.');
        return;
      }

      setState({
        keepWarmEnabled: Boolean(data.keepWarmEnabled),
        keepWarmActiveSpec: data.keepWarmActiveSpec || 's-4vcpu-4gb',
        keepWarmIdleSpec: data.keepWarmIdleSpec || 's-0.5vcpu-512mb',
        keepWarmExpiresAt: data.keepWarmExpiresAt ?? null,
        keepWarmLastPingAt: data.keepWarmLastPingAt ?? null,
        keepWarmLastLatencyMs: data.keepWarmLastLatencyMs ?? null,
        liveRuntimeSpecification: data.liveRuntimeSpecification ?? null,
        siteScopeError: data.siteScopeError ?? null,
      });
      setErrorMessage(null);
    } catch {
      setErrorMessage('Network error while checking Event Performance Mode.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {

    void fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {

    if (!state?.keepWarmEnabled || !state.keepWarmExpiresAt) {
      return;
    }

    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [state?.keepWarmEnabled, state?.keepWarmExpiresAt]);

  const handleAction = async (action: KeepWarmAction) => {

    setPendingAction(action);
    setErrorMessage(null);

    try {
      const response = await fetch('/api/admin/keep-warm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });

      const data = (await response.json()) as KeepWarmState & {
        success?: boolean;
        error?: string;
        message?: string;
      };

      if (!response.ok || !data.success) {
        setErrorMessage(data.message || data.error || 'Failed to update compute specification.');
        return;
      }

      setState({
        keepWarmEnabled: Boolean(data.keepWarmEnabled),
        keepWarmActiveSpec: data.keepWarmActiveSpec || 's-4vcpu-4gb',
        keepWarmIdleSpec: data.keepWarmIdleSpec || 's-0.5vcpu-512mb',
        keepWarmExpiresAt: data.keepWarmExpiresAt ?? null,
        keepWarmLastPingAt: data.keepWarmLastPingAt ?? null,
        keepWarmLastLatencyMs: data.keepWarmLastLatencyMs ?? null,
        liveRuntimeSpecification: data.liveRuntimeSpecification ?? null,
        siteScopeError: null,
      });
      setNowMs(Date.now());
    } catch {
      setErrorMessage('Network error while updating Event Performance Mode.');
    } finally {
      setPendingAction(null);
    }
  };

  const isEnabled = Boolean(state?.keepWarmEnabled);
  const displayedSpec =
    state?.liveRuntimeSpecification ||
    (isEnabled ? state?.keepWarmActiveSpec || 's-4vcpu-4gb' : state?.keepWarmIdleSpec || 's-0.5vcpu-512mb');

  return (
    <div className="border border-neutral-300 rounded-lg bg-white p-4 sm:p-6 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="border border-neutral-300 rounded p-2.5 text-neutral-900 flex-shrink-0">
            <Cpu className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-bold uppercase tracking-wider text-neutral-900">
              Event Performance Mode (4 vCPU / 4 GB)
            </h2>
            <p className="text-xs font-mono text-neutral-700">
              Scales SSR compute between {state?.keepWarmActiveSpec || 's-4vcpu-4gb'} and{' '}
              {state?.keepWarmIdleSpec || 's-0.5vcpu-512mb'} with 2-minute keep-warm pings.
            </p>
          </div>
        </div>

        <span className="self-start sm:self-center border border-neutral-900 rounded px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-neutral-900">
          {isLoading ? 'Checking' : isEnabled ? 'Active' : 'Idle'}
        </span>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="border border-neutral-900 bg-neutral-50 rounded p-3 text-xs font-mono text-neutral-900"
        >
          {errorMessage}
        </div>
      )}

      {state?.siteScopeError && (
        <div className="border border-neutral-300 bg-neutral-50 rounded p-3 text-xs font-mono text-neutral-700">
          Live site spec unavailable: {state.siteScopeError}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="border border-neutral-300 rounded p-3 bg-neutral-50 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-neutral-700">
            <Cpu className="w-4 h-4 text-neutral-900" />
            <span>Runtime Spec</span>
          </div>
          <p className="text-sm font-mono font-bold text-neutral-900">
            {isLoading ? '...' : displayedSpec}
          </p>
        </div>

        <div className="border border-neutral-300 rounded p-3 bg-neutral-50 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-neutral-700">
            <Clock className="w-4 h-4 text-neutral-900" />
            <span>Auto-Shutoff</span>
          </div>
          <p className="text-sm font-mono font-bold text-neutral-900">
            {isLoading
              ? '...'
              : isEnabled
                ? formatCountdown(state?.keepWarmExpiresAt ?? null, nowMs)
                : 'Standby'}
          </p>
        </div>

        <div className="border border-neutral-300 rounded p-3 bg-neutral-50 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-neutral-700">
            <Activity className="w-4 h-4 text-neutral-900" />
            <span>Last Warm Ping</span>
          </div>
          <p className="text-sm font-mono font-bold text-neutral-900">
            {isLoading
              ? '...'
              : state?.keepWarmLastLatencyMs !== null && state?.keepWarmLastLatencyMs !== undefined
                ? `${state.keepWarmLastLatencyMs} ms (${formatLastPingTime(state.keepWarmLastPingAt)})`
                : 'No ping recorded'}
          </p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 pt-1">
        <button
          type="button"
          disabled={isLoading || pendingAction !== null}
          onClick={() => handleAction('enable')}
          className="flex min-h-[44px] flex-1 select-none touch-manipulation items-center justify-center gap-2 rounded border border-neutral-900 bg-neutral-900 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-white transition-transform active:scale-[0.98] disabled:opacity-50"
        >
          <Power className="w-4 h-4" />
          <span>{pendingAction === 'enable' ? 'Scaling Up...' : 'Enable 10h Event Mode'}</span>
        </button>

        <button
          type="button"
          disabled={isLoading || pendingAction !== null || !isEnabled}
          onClick={() => handleAction('extend')}
          className="flex min-h-[44px] flex-1 select-none touch-manipulation items-center justify-center gap-2 rounded border border-neutral-900 bg-white px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-neutral-900 transition-colors hover:bg-neutral-900 hover:text-white active:scale-[0.98] disabled:opacity-50"
        >
          <Clock className="w-4 h-4" />
          <span>{pendingAction === 'extend' ? 'Extending...' : 'Extend +2h'}</span>
        </button>

        <button
          type="button"
          disabled={isLoading || pendingAction !== null || !isEnabled}
          onClick={() => handleAction('disable')}
          className="flex min-h-[44px] flex-1 select-none touch-manipulation items-center justify-center gap-2 rounded border border-neutral-300 bg-white px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-neutral-900 transition-colors hover:border-neutral-900 hover:bg-neutral-900 hover:text-white active:scale-[0.98] disabled:opacity-50"
        >
          <Power className="w-4 h-4" />
          <span>{pendingAction === 'disable' ? 'Scaling Down...' : 'Disable & Scale Down'}</span>
        </button>
      </div>
    </div>
  );
}
