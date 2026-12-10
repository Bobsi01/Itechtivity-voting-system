"use client";

import { useState } from "react";
import { CheckCircle2, ExternalLink } from "lucide-react";
import { StaffMasthead } from "@/components/staff/staff-masthead";
import theme from "@/components/public/public-theme.module.css";
import { publicFontVariables } from "../public-fonts";
import { getAllReleases, type VersionRelease } from "@/lib/version/releases";
import { SimpleSelect } from "@/components/ui/simple-select";

export default function NotificationsPage() {

  const releases: VersionRelease[] = getAllReleases();
  const [selectedVersion, setSelectedVersion] = useState<string>(
    releases[0]?.version ?? ""
  );

  const currentRelease =
    releases.find((r) => r.version === selectedVersion) ?? releases[0];

  return (
    <div className={`${publicFontVariables} ${theme.theme} flex flex-col`}>
      <StaffMasthead title="Release notes" showNotifications={false} showLogout={false} />

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-6">
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 lg:gap-10 items-start">
        <div className="md:hidden">
          <SimpleSelect
            value={currentRelease?.version ?? ""}
            onChange={setSelectedVersion}
            ariaLabel="Release version"
            options={releases.map((release) => ({
              value: release.version,
              label: `${release.version}, ${release.releaseDate}${release.isLatest ? " (latest)" : ""}`,
            }))}
          />
        </div>
        <aside
          className="hidden md:block md:col-span-4 space-y-3 md:sticky md:top-6 self-start"
          aria-label="Release versions list"
        >
          <div className="border-b-2 border-neutral-900 pb-2 flex items-baseline justify-between">
            <h2 className="font-(family-name:--font-display) text-lg font-extrabold text-neutral-900">
              Versions
            </h2>
            <span className="text-xs font-mono tabular-nums text-neutral-600">
              {releases.length} {releases.length === 1 ? "release" : "releases"}
            </span>
          </div>

          <ul className="divide-y divide-neutral-200">
            {releases.map((release) => {
              const isSelected = release.version === currentRelease?.version;
              return (
                <li key={release.version}>
                  <button
                    type="button"
                    onClick={() => setSelectedVersion(release.version)}
                    aria-current={isSelected ? "true" : undefined}
                    className={`w-full text-left py-3 pr-2 pl-3 border-l-4 transition-colors min-h-[44px] touch-manipulation select-none flex flex-col gap-1 ${
                      isSelected
                        ? "border-(--spot) bg-(--card)"
                        : "border-transparent hover:bg-(--card)"
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold tabular-nums text-neutral-900">
                        {release.version}
                      </span>
                      {release.isLatest && (
                        <span className="text-xs font-semibold px-1.5 py-0.5 border border-neutral-900 rounded text-neutral-900">
                          Latest
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-neutral-600 font-mono">{release.releaseDate}</span>
                    <span className="text-sm text-neutral-800 line-clamp-2 leading-snug">{release.title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Column 2: Selected Release Details & Changes */}
        <section
          className="md:col-span-8 lg:col-span-8"
          aria-label="Release details and changes"
        >
          {currentRelease ? (
            <article className="max-w-[72ch] space-y-8">
              {/* Release Header */}
              <header className="border-b-2 border-neutral-900 pb-4">
                <p className="font-mono text-sm tabular-nums text-neutral-600 select-text">
                  {currentRelease.version}, {currentRelease.releaseDate}
                </p>
                <h2 className="font-(family-name:--font-display) text-2xl sm:text-3xl font-extrabold leading-tight text-neutral-900 mt-1">
                  {currentRelease.title}
                </h2>
              </header>

              {/* Highlighted Major Updates */}
              <div className="space-y-2.5">
                <h3 className="font-(family-name:--font-display) text-lg font-extrabold text-neutral-900">
                  Highlights
                </h3>
                <ul className="divide-y divide-neutral-200 border-y border-neutral-200">
                  {currentRelease.majorHighlights.map((highlight, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 py-3 text-neutral-900 text-sm font-medium"
                    >
                      <CheckCircle2 className="w-4 h-4 text-neutral-900 flex-shrink-0 mt-0.5" />
                      <span className="leading-snug">{highlight}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Detailed Changes & Point Allocations */}
              <div className="space-y-2.5">
                <h3 className="font-(family-name:--font-display) text-lg font-extrabold text-neutral-900">
                  Changes and points
                </h3>
                <div className="divide-y divide-neutral-200 border-y border-neutral-200">
                  {currentRelease.minorChanges.map((change, idx) => (
                    <div
                      key={idx}
                      className="flex items-start justify-between gap-3 py-2.5 text-sm text-neutral-800"
                    >
                      <span className="flex-1 min-w-0 leading-relaxed">{change.description}</span>
                      <span className="font-mono tabular-nums font-bold text-xs px-2 py-0.5 border border-neutral-900 rounded text-neutral-900 flex-shrink-0">
                        +{change.points} pt{change.points > 1 ? "s" : ""}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Contributors Section */}
              <div className="space-y-2.5">
                <h3 className="font-(family-name:--font-display) text-lg font-extrabold text-neutral-900">
                  Contributors
                </h3>
                <div className="flex flex-wrap gap-2.5">
                  {currentRelease.contributors.map((contrib, idx) => (
                    <div
                      key={idx}
                      className="flex flex-wrap items-center justify-between gap-3 py-2 pr-1 w-full sm:w-auto"
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-neutral-900 block">
                          {contrib.name}
                        </span>
                        {contrib.role && (
                          <span className="text-xs text-neutral-700">
                            {contrib.role}
                          </span>
                        )}
                      </div>
                      <a
                        href={`https://github.com/${contrib.githubUsername.replace(/^@/, '')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 px-3 py-2 border border-neutral-300 hover:border-neutral-900 rounded text-xs font-mono font-semibold text-neutral-800 hover:text-neutral-900 transition-colors min-h-[44px] touch-manipulation select-none shrink-0"
                      >
                        <svg
                          className="w-4 h-4 fill-current"
                          viewBox="0 0 24 24"
                          aria-hidden="true"
                        >
                          <path
                            fillRule="evenodd"
                            clipRule="evenodd"
                            d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                          />
                        </svg>
                        <span>{contrib.githubUsername.replace(/^@/, '')}</span>
                        <ExternalLink className="w-3 h-3 text-neutral-700" />
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            </article>
          ) : (
            <div className="p-8 border border-neutral-300 rounded-lg text-center text-neutral-700 font-mono text-xs">
              No release selected.
            </div>
          )}
        </section>
      </div>
      </main>
    </div>
  );
}
