import { z } from 'zod';

export interface ShortSummaryInput {
  action: string;
  summary: string;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  details: unknown;
}

const text = z.string().optional().catch(undefined);
const count = z.number().int().positive().optional().catch(undefined);

// Stored details come from older releases too, so one unexpected field must not hide the others
const DetailsSchema = z.object({
  email: text,
  attemptedEmail: text,
  newUserEmail: text,
  boothCode: text,
  awardTitle: text,
  buyerName: text,
  cardSerial: text,
  code: text,
  name: text,
  quantity: count,
  cardCount: count,
  serials: z.array(z.string()).optional().catch(undefined),
  batchNumber: count,
  totalCards: z.number().optional().catch(undefined),
  deleted: z.boolean().optional().catch(undefined),
  updates: z.object({ isActive: z.boolean().optional() }).optional().catch(undefined),
});

type Details = z.infer<typeof DetailsSchema>;

function describeSale(details: Details, summary: string): string {

  const match = summary.match(/activated\s+(\d+)\s+(?:Bingo\s+)?Card.*?\sfor\s+([^([.]+)/i);
  const quantity = details.quantity ?? details.cardCount ?? (details.serials?.length || Number(match?.[1] ?? 0));
  const buyer = details.buyerName ?? match?.[2].trim();
  const sold = quantity ? `${quantity} ${quantity === 1 ? 'card' : 'cards'}` : 'Cards sold';

  return buyer ? `${sold}, ${buyer}` : sold;
}

function describeProgramChange({ code, name, deleted, updates }: Details): string {

  if (deleted) return code ? `Removed program ${code}` : 'Removed a program';
  if (!code) return 'Changed a program';
  if (updates?.isActive === false) return `Hid program ${code}`;
  if (updates?.isActive === true) return `Showed program ${code}`;
  return !updates && name ? `Added program ${code}` : `Updated program ${code}`;
}

/** The sentence after the actor's name, for actions that have no title of their own. */
function stripActor({ action, summary, actorName, actorRole }: ShortSummaryInput): string {

  let cleaned = summary;
  const prefix = `${actorName} (${actorRole})`;
  if (cleaned.startsWith(prefix)) {
    cleaned = cleaned.slice(prefix.length).trim();
  } else if (cleaned.startsWith(actorName)) {
    cleaned = cleaned.slice(actorName.length).trim();
  }

  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : action;
}

/** The title of an audit entry in the list and the detail view. */
export function getShortSummary(log: ShortSummaryInput): string {

  const parsed = DetailsSchema.safeParse(log.details);
  const details: Details = parsed.success ? parsed.data : DetailsSchema.parse({});

  switch (log.action) {
    case 'AUTH_LOGIN_SUCCESS': {
      const email = details.email || log.actorEmail;
      return email ? `Signed in: ${email}` : 'Signed in successfully';
    }

    case 'AUTH_LOGIN_FAILED':
      return details.attemptedEmail ? `Failed sign-in: ${details.attemptedEmail}` : 'Failed sign-in attempt';

    case 'AUTH_LOGOUT':
      return 'Signed out of session';

    case 'VOTE_CAST': {
      if (details.boothCode && details.awardTitle) {
        return `${details.boothCode}, ${details.awardTitle}`;
      }
      const match = log.summary.match(/Exhibitor\s+([^\s(]+).*?for award\s+"([^"]+)"/i);
      return match ? `${match[1]}, ${match[2]}` : 'Vote stub redeemed';
    }

    case 'REGISTRATION_BIND':
      return describeSale(details, log.summary);

    case 'PRODUCTION_GENERATE_BATCH': {
      if (details.batchNumber) {
        return `Batch #${details.batchNumber} (${details.totalCards ?? 0} Cards)`;
      }
      const match = log.summary.match(/Batch\s+#([0-9]+)/i);
      return match ? `Batch #${match[1]} generated` : 'Production batch generated';
    }

    case 'PRODUCTION_CALIBRATION':
      return 'Calibration sheet generated';

    case 'ADMIN_PAUSE_REGISTRATION':
      return 'Registration paused';

    case 'ADMIN_OPEN_REGISTRATION':
      return 'Registration opened';

    case 'ADMIN_FREEZE_VOTING':
      return 'Global voting freeze paused scans';

    case 'ADMIN_UNFREEZE_VOTING':
      return 'Global voting freeze lifted';

    case 'ADMIN_LOCK_AWARDS':
      return 'Award configurations locked';

    case 'ADMIN_UNLOCK_AWARDS':
      return 'Award configurations unlocked';

    case 'ADMIN_UPDATE_AWARDS':
      return 'Updated award categories';

    case 'ADMIN_VOID_CARD':
      return details.cardSerial ? `Voided Card #${details.cardSerial}` : 'Voided Bingo Card';

    case 'ADMIN_RESTORE_CARD':
      return details.cardSerial ? `Restored Card #${details.cardSerial}` : 'Restored Bingo Card';

    case 'ADMIN_BOOTH_UPSERT': {
      const code = details.code || details.boothCode;
      return code ? `Configured booth ${code}` : 'Booth configured';
    }

    // The logo is stored before the booth is saved, so the entry cannot name the booth
    case 'ADMIN_BOOTH_LOGO_UPLOAD':
      return 'Uploaded a booth logo';

    case 'ADMIN_PROGRAM_UPSERT':
      return describeProgramChange(details);

    case 'ADMIN_EXPORT_CSV':
      return 'Certified CSV data exported';

    case 'EXHIBITOR_BOOTH_UPDATE': {
      const code = details.code || details.boothCode;
      return code ? `Exhibitor updated booth ${code}` : 'Exhibitor updated booth';
    }

    case 'EXHIBITOR_COEXHIBITOR_CREATE': {
      const email = details.newUserEmail || details.email;
      return email ? `Added co-exhibitor: ${email}` : 'Added co-exhibitor';
    }

    case 'ADMIN_BOOTH_MEMBER_REMOVE':
      return details.email ? `Removed booth account: ${details.email}` : 'Removed a booth account';

    case 'ADMIN_BOOTH_MEMBER_EMAIL':
      return details.email ? `Changed booth email to: ${details.email}` : 'Changed a booth email';

    case 'ADMIN_REFUND_CARD':
      return details.cardSerial ? `Refunded Card #${details.cardSerial}` : 'Refunded a card';

    default:
      return stripActor(log);
  }
}
