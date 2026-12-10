"use client";

import { Download, FileSpreadsheet, History, ShieldAlert, Users } from "lucide-react";
import { Panel, staffButton } from "@/components/staff/staff-ui";

const EXPORT_ITEMS = [
  {
    title: "Final standings",
    description: "Every booth ranked by total votes, with a count per award slot.",
    href: "/api/admin/export?type=standings",
    filename: "itechtivity-2027-official-standings.csv",
    icon: FileSpreadsheet,
  },
  {
    title: "Vote record",
    description: "Every vote with its time, stub serial, card, booth, and scanning account.",
    href: "/api/admin/export?type=votes",
    filename: "itechtivity-2027-vote-audit-trail.csv",
    icon: ShieldAlert,
  },
  {
    title: "Registrations",
    description: "Every sale with buyer category, program and section, card serials, and desk clerk.",
    href: "/api/admin/export?type=registrations",
    filename: "itechtivity-2027-registration-demographics.csv",
    icon: Users,
  },
  {
    title: "Staff activity log",
    description: "Admin switches, card binds, booth edits, and other staff actions in time order.",
    href: "/api/admin/export?type=audit",
    filename: "itechtivity-2027-audit-logs.csv",
    icon: History,
  },
] as const;

export function DataExportCard() {

  return (
    <Panel title="CSV downloads" icon={Download} flush>
      <ul className="divide-y divide-neutral-200">
        {EXPORT_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.href} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="flex min-w-0 items-start gap-3">
                <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-neutral-700" />
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-neutral-900">{item.title}</h3>
                  <p className="text-sm text-neutral-600">{item.description}</p>
                </div>
              </div>
              <a
                href={item.href}
                download={item.filename}
                aria-label={`Download ${item.title} CSV`}
                className={`${staffButton.secondary} shrink-0`}
              >
                <Download aria-hidden="true" />
                <span className="hidden sm:inline">Download</span>
              </a>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
