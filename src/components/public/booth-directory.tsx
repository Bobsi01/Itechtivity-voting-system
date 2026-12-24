"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ExternalLink, MapPin, Search, Users, X } from "lucide-react";
import styles from "./booth-directory.module.css";
import { BOOTH_PROGRAM_CODES } from "@/lib/booths/programs";
import { VenueFloorMap } from "@/components/public/venue-floor-map";
import { AwardStubs } from "@/components/public/award-stubs";
import { VotingStory } from "@/components/public/voting-story";
import { FilterSelect, type FilterOption } from "@/components/public/filter-select";
import theme from "@/components/public/public-theme.module.css";
import { toSafeWebUrl } from "@/lib/utils/format";
import { useBrokenImages } from "@/lib/ui/use-broken-images";

export interface PublicBoothItem {
  id: string;
  code: string;
  projectTitle: string;
  description?: string | null;
  websiteUrl?: string | null;
  coverUrl?: string | null;
  mapSlot?: string | null;
  capstoneCategory: string;
  programCode: string | null;
  teamMembers: string | null;
  tableNumber: string | null;
  logoUrl?: string | null;
}

export interface PublicAwardItem {
  id: string;
  slotNumber: number;
  title: string;
  description: string | null;
}

interface BoothDirectoryProps {
  booths: PublicBoothItem[];
  awards: PublicAwardItem[];
  programCodes?: string[];
  activeView: "directory" | "map" | "rules" | "awards";
}

const PAGE_SIZE = 12;

export function BoothDirectory({ booths, awards, programCodes = [], activeView }: BoothDirectoryProps) {

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedProgram, setSelectedProgram] = useState("");
  const [page, setPage] = useState(1);
  const { usableImage, markBroken } = useBrokenImages();
  const categories = Array.from(new Set(booths.map((booth) => booth.capstoneCategory))).filter(Boolean).sort();
  const availableProgramCodes = Array.from(
    new Set([
      ...BOOTH_PROGRAM_CODES,
      ...programCodes,
      ...booths.map((booth) => booth.programCode).filter((code): code is string => Boolean(code)),
    ])
  );
  const categoryOptions: FilterOption[] = [
    { value: "", label: "All categories" },
    ...categories.map((category) => ({ value: category, label: category })),
  ];
  const programOptions: FilterOption[] = [
    { value: "", label: "All programs" },
    ...availableProgramCodes.map((program) => ({ value: program, label: program })),
    { value: "unassigned", label: "Not assigned" },
  ];
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredBooths = booths.filter((booth) => {

    const searchableText = [
      booth.code,
      booth.projectTitle,
      booth.description,
      booth.mapSlot,
      booth.teamMembers,
      booth.tableNumber,
      booth.capstoneCategory,
      booth.programCode,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    const matchesProgram = !selectedProgram || (selectedProgram === "unassigned" ? !booth.programCode : booth.programCode === selectedProgram);
    return searchableText.includes(normalizedQuery) && (!selectedCategory || booth.capstoneCategory === selectedCategory) && matchesProgram;
  });

  const pageCount = Math.max(1, Math.ceil(filteredBooths.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const firstIndex = (currentPage - 1) * PAGE_SIZE;
  const visibleBooths = filteredBooths.slice(firstIndex, firstIndex + PAGE_SIZE);
  const hasFilters = Boolean(searchQuery || selectedCategory || selectedProgram);
  const unassignedCount = booths.filter((booth) => !booth.programCode).length;
  const resultsSummary = filteredBooths.length
    ? `${firstIndex + 1} to ${Math.min(firstIndex + PAGE_SIZE, filteredBooths.length)} of ${filteredBooths.length} ${filteredBooths.length === 1 ? "project" : "projects"}`
    : "0 projects";

  function resetFilters() {

    setSearchQuery("");
    setSelectedCategory("");
    setSelectedProgram("");
    setPage(1);
  }

  function changePage(nextPage: number) {

    setPage(nextPage);
    document.getElementById("project-results")?.focus({ preventScroll: true });
    document.getElementById("project-results")?.scrollIntoView({ block: "start" });
  }

  const assignedBooths = booths.filter((booth): booth is PublicBoothItem & { mapSlot: string } => Boolean(booth.mapSlot));

  return (
    <div className={styles.directory}>
      {activeView === "directory" && (
        <section aria-labelledby="projects-title">
          <div className={styles.filters}>
            <div className={styles.searchField}>
              <label htmlFor="booth-search-input" className="sr-only">Search projects, teams, or booth codes</label>
              <Search size={20} strokeWidth={1.75} aria-hidden="true" />
              <input id="booth-search-input" type="search" autoComplete="off" enterKeyHint="search" value={searchQuery} placeholder="Project, team or booth code" onChange={(event) => {

                setSearchQuery(event.target.value);
                setPage(1);
              }} />
              {searchQuery && (
                <button type="button" aria-label="Clear search" onClick={() => {

                  setSearchQuery("");
                  setPage(1);
                }}>
                  <X size={18} aria-hidden="true" />
                </button>
              )}
            </div>
            <FilterSelect
              label="Category"
              value={selectedCategory}
              options={categoryOptions}
              onChange={(nextValue) => {

                setSelectedCategory(nextValue);
                setPage(1);
              }}
            />
            <FilterSelect
              label="Program"
              value={selectedProgram}
              options={programOptions}
              onChange={(nextValue) => {

                setSelectedProgram(nextValue);
                setPage(1);
              }}
            />
          </div>

          {unassignedCount > 0 && selectedProgram === "unassigned" && (
            <p className={styles.note}>{unassignedCount} {unassignedCount === 1 ? "group has" : "groups have"} no program assigned yet. They appear under All programs and Not assigned.</p>
          )}

          <div className={styles.resultsHeader} id="project-results" tabIndex={-1}>
            <p role="status">{resultsSummary}{hasFilters && `, ${booths.length} in total`}</p>
            {hasFilters && <button type="button" onClick={resetFilters}>Clear filters <X size={15} aria-hidden="true" /></button>}
          </div>

          {visibleBooths.length ? (
            <ul className={styles.projectList}>
              {visibleBooths.map((booth) => {
                const cover = usableImage(booth.coverUrl);
                const logo = usableImage(booth.logoUrl);
                return (
                <li key={booth.id} className={styles.project}>
                  {cover && (
                    <div className={styles.cover}>
                      <Image src={cover} alt="" fill unoptimized sizes="(min-width: 1024px) 33vw, 100vw" onError={() => markBroken(cover)} className={styles.coverImage} />
                    </div>
                  )}

                  <div className={styles.projectHead}>
                    <span className={`${theme.sticker} ${styles.codeSticker}`} aria-label={`Booth ${booth.code}`}>{booth.code}</span>
                    <div className={styles.projectTags}>
                      <span>{booth.capstoneCategory || "Capstone project"}</span>
                      {booth.programCode && <span className={styles.program}>{booth.programCode}</span>}
                    </div>
                    {logo && (
                      <Image src={logo} alt={`${booth.projectTitle} logo`} width={44} height={44} unoptimized onError={() => markBroken(logo)} className={styles.logo} />
                    )}
                  </div>

                  <h2>{booth.projectTitle}</h2>
                  {booth.description && <p className={styles.synopsis}>{booth.description}</p>}

                  <dl className={styles.projectMeta}>
                    <div>
                      <dt><MapPin size={16} strokeWidth={1.75} aria-label="Location" /></dt>
                      <dd>
                        {booth.tableNumber ? `Table ${booth.tableNumber}` : "Table to be announced"}
                        {booth.mapSlot && `, floor slot ${booth.mapSlot}`}
                      </dd>
                    </div>
                    {booth.teamMembers && (
                      <div>
                        <dt><Users size={16} strokeWidth={1.75} aria-label="Team" /></dt>
                        <dd>{booth.teamMembers}</dd>
                      </div>
                    )}
                  </dl>

                  {toSafeWebUrl(booth.websiteUrl) && (
                    <a href={toSafeWebUrl(booth.websiteUrl) ?? undefined} target="_blank" rel="noopener noreferrer" className={styles.websiteLink}>
                      Open project website <ExternalLink size={15} strokeWidth={1.75} aria-hidden="true" />
                      <span className="sr-only">for {booth.projectTitle} (opens in a new tab)</span>
                    </a>
                  )}
                </li>
                );
              })}
            </ul>
          ) : (
            <div className={styles.emptyState}>
              <h2>{booths.length ? "No project matches that search." : "Projects are not listed yet."}</h2>
              <p>{booths.length ? "Try a booth code like CS-07, part of a project name, or a different program." : "The event team adds projects before the exhibit. Check back closer to the date."}</p>
              {hasFilters && <button type="button" className={theme.primaryAction} onClick={resetFilters}>Show all projects</button>}
            </div>
          )}

          {pageCount > 1 && (
            <nav className={styles.pagination} aria-label="Project pages">
              <button type="button" disabled={currentPage === 1} onClick={() => changePage(currentPage - 1)}><ArrowLeft size={18} aria-hidden="true" /> Previous</button>
              <p>Page <strong>{currentPage}</strong> of {pageCount}</p>
              <button type="button" disabled={currentPage === pageCount} onClick={() => changePage(currentPage + 1)}>Next <ArrowRight size={18} aria-hidden="true" /></button>
            </nav>
          )}
        </section>
      )}

      {activeView === "map" && (
        <section className={styles.viewSection} aria-labelledby="floormap-heading">
          {assignedBooths.length > 0 ? (
            <>
              <div className={styles.viewIntro}>
                <h2 id="floormap-heading">Hall layout</h2>
                <p>{assignedBooths.length} of {booths.length} projects have a floor position. Tap a booth to see its project. For the rest, use the table number in the project list.</p>
              </div>
              <div className={styles.mapFrame}>
                <VenueFloorMap booths={assignedBooths} mode="public" />
              </div>
            </>
          ) : (
            <div className={styles.pendingMap}>
              <h2 id="floormap-heading">Booth positions are being finalized.</h2>
              <p>Until the floor plan is set, every project in the list shows its table number.</p>
              <Link href="/projects" className={theme.primaryAction}>Find a project <ArrowRight size={18} aria-hidden="true" /></Link>
              <details className={styles.preview}>
                <summary>Preview the empty 52-slot hall</summary>
                <div className={styles.mapFrame}>
                  <VenueFloorMap booths={[]} mode="public" />
                </div>
              </details>
            </div>
          )}
        </section>
      )}

      {activeView === "rules" && (
        <section className={styles.viewSection} aria-labelledby="guide-title">
          <VotingStory headingId="guide-title" heading="Four steps, one card" idPrefix="guide-step" showDetail />
        </section>
      )}

      {activeView === "awards" && (
        <section className={styles.viewSection} aria-labelledby="awards-title">
          <div className={styles.viewIntro}>
            <h2 id="awards-title">Match the stub to the award</h2>
            <p>Each stub on your card carries a slot number. Hand the matching stub to the booth you want to win that award.</p>
          </div>
          <AwardStubs awards={awards} />
        </section>
      )}
    </div>
  );
}
