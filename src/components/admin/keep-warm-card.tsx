'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, Clock, Cpu, Power } from 'lucide-react';
import { ActionMenu } from '@/components/ui/action-menu';
import { ConfirmDialog } from '@/components/staff/staff-ui';
import { describeApiError } from '@/lib/http/api-error';
import { staffFetch } from '@/lib/http/staff-fetch';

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
  const [pendingConfirm, setPendingConfirm] = useState<'enable' | 'disable' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const fetchStatus = useCallback(async () => {

    try {
      const response = await staffFetch('/api/admin/keep-warm', {
        method: 'GET',
        cache: 'no-store',
      });
      const data = (await response.json()) as KeepWarmState & {
        success?: boolean;
        error?: string;
      };

      if (!response.ok || !data.success) {
        setErrorMessage(describeApiError(response.status, data, 'Could not load the Event Performance Mode status. Try again.', response.headers.get('Retry-After')));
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
      const response = await staffFetch('/api/admin/keep-warm', {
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
        setErrorMessage(describeApiError(response.status, data, 'Event Performance Mode was not changed. Try again.', response.headers.get('Retry-After')));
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

  const statusLabel = isLoading
    ? 'Checking'
    : isEnabled
      ? `Event mode on, shuts off in ${formatCountdown(state?.keepWarmExpiresAt ?? null, nowMs)}`
      : 'Idle';
  const pingLabel =
    state?.keepWarmLastLatencyMs !== null && state?.keepWarmLastLatencyMs !== undefined
      ? `Last ping ${state.keepWarmLastLatencyMs} ms, ${formatLastPingTime(state.keepWarmLastPingAt)}`
      : 'No ping recorded yet';
  const isBusy = isLoading || pendingAction !== null;

  return (
    <section aria-labelledby="keep-warm-heading" className="rounded-md border border-neutral-300 bg-(--card)">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Cpu aria-hidden="true" className="size-5 shrink-0 text-neutral-700" />
          <div className="min-w-0">
            <h2 id="keep-warm-heading" className="text-sm font-semibold text-neutral-900">
              Site performance
            </h2>
            <p className="text-sm text-neutral-700" aria-live="polite">
              <span className="font-semibold text-neutral-900">{statusLabel}</span>
              <span className="font-mono tabular-nums">{isLoading ? '' : ` (${displayedSpec})`}</span>
            </p>
          </div>
        </div>

        <ActionMenu
          label={pendingAction ? 'Updating...' : 'Event mode'}
          triggerIcon={pendingAction ? Clock : undefined}
          header={
            <span className="flex items-center gap-2">
              <Activity aria-hidden="true" className="size-4" />
              {pingLabel}
            </span>
          }
          groups={[
            {
              items: [
                {
                  label: 'Turn on for 10 hours',
                  hint: `Scales the site to ${state?.keepWarmActiveSpec || 's-4vcpu-4gb'} for the event day.`,
                  icon: Power,
                  disabled: isBusy,
                  onSelect: () => setPendingConfirm('enable'),
                },
                {
                  label: 'Extend by 2 hours',
                  icon: Clock,
                  disabled: isBusy || !isEnabled,
                  onSelect: () => void handleAction('extend'),
                },
                {
                  label: 'Turn off now',
                  hint: `Scales back to ${state?.keepWarmIdleSpec || 's-0.5vcpu-512mb'}.`,
                  icon: Power,
                  tone: 'danger',
                  disabled: isBusy || !isEnabled,
                  onSelect: () => setPendingConfirm('disable'),
                },
              ],
            },
          ]}
        />
      </div>

      {errorMessage && (
        <p role="alert" className="border-t border-neutral-200 px-4 py-2.5 text-sm text-neutral-900">
          {errorMessage}
        </p>
      )}

      <ConfirmDialog
        isOpen={pendingConfirm !== null}
        title={pendingConfirm === 'enable' ? 'Turn on event mode?' : 'Turn off event mode?'}
        body={
          pendingConfirm === 'enable'
            ? `The site scales up to ${state?.keepWarmActiveSpec || 's-4vcpu-4gb'} for 10 hours, which costs more on the Appwrite plan. It turns itself off when the time runs out.`
            : `The site scales back to ${state?.keepWarmIdleSpec || 's-0.5vcpu-512mb'} now. Pages may load slower under event-day traffic.`
        }
        confirmLabel={pendingConfirm === 'enable' ? 'Turn on' : 'Turn off'}
        isBusy={isBusy}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const action = pendingConfirm;
          setPendingConfirm(null);
          if (action) void handleAction(action);
        }}
      />

      {state?.siteScopeError && (
        <p className="border-t border-neutral-200 px-4 py-2.5 text-sm text-neutral-700">
          The live site size could not be read, so the expected size is shown. This is normal when running locally.
        </p>
      )}
    </section>
  );
}
