import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import { z } from 'zod';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  listAllRows,
  runTablesDbTransaction,
  type AwardRow,
  type EventConfigRow,
  readEventConfigRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { hasDuplicateTitles } from '@/lib/awards/titles';
import { recordAuditLog, createHumanReadableSummary } from '@/lib/audit/log';
import { invalidateReferenceData } from '@/lib/cache/reference-data';
import { broadcastSystemConfigEvent, broadcastAuditEvent } from '@/lib/appwrite/server';
import { getClientIp } from '@/lib/security/rate-limiter';

const UpdateConfigSchema = z.object({
  isAwardsLocked: z.boolean().optional(),
  isVotingOpen: z.boolean().optional(),
  isRegistrationOpen: z.boolean().optional(),
  awardUpdates: z
    .array(
      z.object({
        slotNumber: z.number().int().min(1).max(6),
        title: z.string().trim().min(2).max(60),
      })
    )
    .refine((updates) => new Set(updates.map((update) => update.slotNumber)).size === updates.length, {
      message: 'Each award slot can appear once.',
    })
    .optional(),
});

export async function POST(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const body = await readBoundedJson(request);
    const parsed = UpdateConfigSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'INVALID_CONFIG_INPUT' }, { status: 400 });
    }

    const { isAwardsLocked, isVotingOpen, isRegistrationOpen, awardUpdates } = parsed.data;
    const clientIp = getClientIp(request);

    const outcome = await runTablesDbTransaction(async (tx) => {

      const firstConfig = await readEventConfigRow(tx.tablesDB, tx.databaseId);
      if (!firstConfig) {
        return { kind: 'not_found' as const };
      }

      // Prevent modifying award titles if awards configuration is locked to physical print
      if (awardUpdates && awardUpdates.length > 0 && firstConfig.isAwardsLocked && isAwardsLocked !== false) {
        return { kind: 'locked' as const };
      }

      if (awardUpdates && awardUpdates.length > 0) {
        const awards = await listAllRows<AwardRow>(
          CORE_TABLES.AWARDS,
          [Query.orderAsc('slotNumber')],
          tx.databaseId
        );
        const awardBySlot = new Map<number, AwardRow>();
        for (const award of awards) {
          awardBySlot.set(award.slotNumber, award);
        }

        // Votes show under their award title, so two awards with one title look like one award
        const finalTitles = new Map(awards.map((award) => [award.slotNumber, award.title]));
        for (const item of awardUpdates) finalTitles.set(item.slotNumber, item.title);
        if (hasDuplicateTitles([...finalTitles.values()])) {
          return { kind: 'duplicate_title' as const };
        }

        for (const item of awardUpdates) {
          const targetAward = awardBySlot.get(item.slotNumber);
          if (targetAward) {
            await tx.tablesDB.updateRow<AwardRow>({
              databaseId: tx.databaseId,
              tableId: CORE_TABLES.AWARDS,
              rowId: targetAward.$id,
              data: { title: item.title },
              transactionId: tx.transactionId,
            });
          }
        }
      }

      const configUpdates: Partial<Pick<EventConfigRow, 'isAwardsLocked' | 'isVotingOpen' | 'isRegistrationOpen'>> = {
        ...(isAwardsLocked !== undefined ? { isAwardsLocked } : {}),
        ...(isVotingOpen !== undefined ? { isVotingOpen } : {}),
        ...(isRegistrationOpen !== undefined ? { isRegistrationOpen } : {}),
      };

      if (Object.keys(configUpdates).length > 0) {
        await tx.tablesDB.updateRow<EventConfigRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.EVENT_CONFIG,
          rowId: firstConfig.$id,
          data: configUpdates,
          transactionId: tx.transactionId,
        });
      }

      const auditActionsToBroadcast: string[] = [];

      if (isRegistrationOpen !== undefined && isRegistrationOpen !== firstConfig.isRegistrationOpen) {
        const actionName = isRegistrationOpen ? 'ADMIN_OPEN_REGISTRATION' : 'ADMIN_PAUSE_REGISTRATION';
        const summary = isRegistrationOpen
          ? `${session.fullName} (${session.role}) opened event registration: cashier card sales and attendee activations are active.`
          : `${session.fullName} (${session.role}) paused event registration: all cashier card sales and activations paused.`;

        await recordAuditLog({
          userId: session.userId,
          actorName: session.fullName,
          actorEmail: session.email,
          actorRole: session.role,
          action: actionName,
          resource: 'SYSTEM_CONFIG',
          summary,
          details: {
            previous: firstConfig.isRegistrationOpen,
            current: isRegistrationOpen,
          },
          ipAddress: clientIp,
          transactionId: tx.transactionId,
        });
        auditActionsToBroadcast.push(actionName);
      }

      if (isVotingOpen !== undefined && isVotingOpen !== firstConfig.isVotingOpen) {
        const actionName = isVotingOpen ? 'ADMIN_UNFREEZE_VOTING' : 'ADMIN_FREEZE_VOTING';
        await recordAuditLog({
          userId: session.userId,
          actorName: session.fullName,
          actorEmail: session.email,
          actorRole: session.role,
          action: actionName,
          resource: 'SYSTEM_CONFIG',
          summary: createHumanReadableSummary(actionName, {
            actorName: session.fullName,
            actorRole: session.role,
          }),
          details: { previous: firstConfig.isVotingOpen, current: isVotingOpen },
          ipAddress: clientIp,
          transactionId: tx.transactionId,
        });
        auditActionsToBroadcast.push(actionName);
      }

      if (isAwardsLocked !== undefined && isAwardsLocked !== firstConfig.isAwardsLocked) {
        const actionName = isAwardsLocked ? 'ADMIN_LOCK_AWARDS' : 'ADMIN_UNLOCK_AWARDS';
        await recordAuditLog({
          userId: session.userId,
          actorName: session.fullName,
          actorEmail: session.email,
          actorRole: session.role,
          action: actionName,
          resource: 'SYSTEM_CONFIG',
          summary: createHumanReadableSummary(actionName, {
            actorName: session.fullName,
            actorRole: session.role,
          }),
          details: { previous: firstConfig.isAwardsLocked, current: isAwardsLocked },
          ipAddress: clientIp,
          transactionId: tx.transactionId,
        });
        auditActionsToBroadcast.push(actionName);
      }

      if (awardUpdates && awardUpdates.length > 0) {
        const updateSummary = awardUpdates.map((u) => `Slot ${u.slotNumber}: "${u.title}"`).join(', ');
        await recordAuditLog({
          userId: session.userId,
          actorName: session.fullName,
          actorEmail: session.email,
          actorRole: session.role,
          action: 'ADMIN_UPDATE_AWARDS',
          resource: 'SYSTEM_CONFIG',
          summary: createHumanReadableSummary('ADMIN_UPDATE_AWARDS', {
            actorName: session.fullName,
            actorRole: session.role,
            details: updateSummary,
          }),
          details: { updates: awardUpdates },
          ipAddress: clientIp,
          transactionId: tx.transactionId,
        });
        auditActionsToBroadcast.push('ADMIN_UPDATE_AWARDS');
      }

      const updatedConfig = {
        ...firstConfig,
        ...configUpdates,
        id: firstConfig.$id,
      };

      return {
        kind: 'updated' as const,
        updatedConfig,
        auditActionsToBroadcast,
      };
    });

    if (outcome.kind === 'not_found') {
      return NextResponse.json({ success: false, error: 'CONFIG_NOT_FOUND' }, { status: 404 });
    }
    if (outcome.kind === 'duplicate_title') {
      return NextResponse.json(
        { success: false, error: 'DUPLICATE_AWARD_TITLE', message: 'Two awards cannot have the same title.' },
        { status: 409 }
      );
    }
    if (outcome.kind === 'locked') {
      return NextResponse.json(
        { success: false, error: 'AWARDS_CONFIGURATION_LOCKED' },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    for (const actionName of outcome.auditActionsToBroadcast) {
      void broadcastAuditEvent({
        eventType: 'AUDIT_EVENT',
        action: actionName,
        resource: 'SYSTEM_CONFIG',
        timestamp: nowIso,
      });
    }

    // Broadcast updated system configuration and voting freeze state to all clients
    await broadcastSystemConfigEvent({
      eventType: 'SYSTEM_CONFIG_EVENT',
      isVotingOpen: outcome.updatedConfig.isVotingOpen,
      isAwardsLocked: outcome.updatedConfig.isAwardsLocked,
      isRegistrationOpen: outcome.updatedConfig.isRegistrationOpen,
      timestamp: nowIso,
    });

    invalidateReferenceData();

    return NextResponse.json({
      success: true,
      config: outcome.updatedConfig,
    });
  } catch (error) {
    console.error('Update config error:', error);
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return NextResponse.json({ success: false, error: 'UPDATE_CONFIG_FAILED' }, { status: 500 });
  }
}

export async function GET() {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();
    const config = await readEventConfigRow(tablesDB, databaseId);

    if (!config) {
      return NextResponse.json({ success: false, error: 'CONFIG_NOT_FOUND' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      config: {
        ...config,
        id: config.$id,
      },
    });
  } catch (error) {
    console.error('Fetch config error:', error);
    return NextResponse.json({ success: false, error: 'FETCH_CONFIG_FAILED' }, { status: 500 });
  }
}
