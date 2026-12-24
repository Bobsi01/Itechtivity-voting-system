export interface BoothProfileFields {
  projectTitle: string;
  description: string;
  websiteUrl: string;
  teamMembers: string;
  logoUrl: string;
  coverUrl: string;
}

const FIELD_NAMES = ['projectTitle', 'description', 'websiteUrl', 'teamMembers', 'logoUrl', 'coverUrl'] as const;

// Held in memory rather than browser storage: it only has to outlive a tab switch, and leaving the page asks first.
let draft: { boothId: string; changes: Partial<BoothProfileFields> } | null = null;

function warnBeforeLeaving(event: Event): void {

  event.preventDefault();
}

/** Keeps only the fields that differ from the saved booth, so a later admin edit to another field is not undone. */
export function keepDraft(boothId: string, fields: BoothProfileFields, saved: BoothProfileFields): void {

  const changes: Partial<BoothProfileFields> = {};
  for (const name of FIELD_NAMES) {
    if (fields[name].trim() !== saved[name].trim()) changes[name] = fields[name];
  }

  if (Object.keys(changes).length === 0) {
    draft = null;
    window.removeEventListener('beforeunload', warnBeforeLeaving);
    return;
  }

  draft = { boothId, changes };
  window.addEventListener('beforeunload', warnBeforeLeaving);
}

export function readDraft(boothId: string): Partial<BoothProfileFields> {

  return draft?.boothId === boothId ? draft.changes : {};
}

/** Drops what a save has stored, even when the form was left while the save was running. */
export function settleDraft(boothId: string, saved: BoothProfileFields): void {

  keepDraft(boothId, { ...saved, ...readDraft(boothId) }, saved);
}
