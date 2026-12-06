import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { Query } from "node-appwrite";
import {
  CORE_TABLES,
  listAllRows,
  type AcademicProgramRow,
  type AwardRow,
  type BoothRow,
} from "@/lib/db/tablesdb";
import { BoothDirectory, type PublicBoothItem, type PublicAwardItem } from "@/components/public/booth-directory";
import { ProjectsMobileNav } from "@/components/public/projects-mobile-nav";
import styles from "./projects.module.css";

export const metadata: Metadata = {
  title: "Capstone Projects | Itechtivity 2027",
  description: "Browse the Itechtivity capstone exhibition. Find projects, teams, booth locations, and award categories.",
};

export const dynamic = "force-dynamic";

const PROJECT_VIEWS = [
  { id: "directory", label: "Capstone projects" },
  { id: "map", label: "Floor map" },
  { id: "rules", label: "Voting guide" },
  { id: "awards", label: "Awards" },
] as const;

export default async function ProjectsPage({ searchParams }: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {

  const { view } = await searchParams;
  const activeView = PROJECT_VIEWS.find((item) => item.id === view)?.id ?? "directory";

  const [booths, awards, activePrograms] = await Promise.all([
    listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [Query.orderAsc("code")]),
    listAllRows<AwardRow>(CORE_TABLES.AWARDS, [
      Query.equal("isActive", true),
      Query.orderAsc("slotNumber"),
    ]),
    listAllRows<AcademicProgramRow>(CORE_TABLES.ACADEMIC_PROGRAMS, [
      Query.equal("isActive", true),
      Query.orderAsc("order"),
      Query.orderAsc("code"),
    ]),
  ]);

  const publicBooths: PublicBoothItem[] = booths.map((b) => ({
    id: b.$id,
    code: b.code,
    projectTitle: b.projectTitle,
    description: b.description,
    websiteUrl: b.websiteUrl,
    coverUrl: b.coverUrl,
    mapSlot: b.mapSlot,
    capstoneCategory: b.capstoneCategory,
    programCode: b.programCode,
    teamMembers: b.teamMembers,
    tableNumber: b.tableNumber,
    logoUrl: b.logoUrl,
  }));

  const publicAwards: PublicAwardItem[] = awards.map((a) => ({
    id: a.$id,
    slotNumber: a.slotNumber,
    title: a.title,
    description: a.description,
  }));

  const publicProgramCodes = activePrograms.map((program) => program.code);

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.wordmark} aria-label="Itechtivity 2027 home">ITECHTIVITY <span>2027</span></Link>
        <ProjectsMobileNav
          activeId={activeView}
          items={[
            ...PROJECT_VIEWS.map((item) => ({
              id: item.id,
              label: item.label,
              href: item.id === "directory" ? "/projects" : `/projects?view=${item.id}`,
            })),
            { id: "validate", label: "Validate card", href: "/validate" },
          ]}
        />
        <nav className={styles.navigation} aria-label="Exhibition navigation">
          {PROJECT_VIEWS.map((item) => (
            <Link key={item.id} href={item.id === "directory" ? "/projects" : `/projects?view=${item.id}`}
              aria-current={activeView === item.id ? "page" : undefined}>
              {item.label}
            </Link>
          ))}
          <Link href="/validate">Validate card</Link>
        </nav>
      </header>

      <section className={styles.intro} aria-labelledby="projects-title">
        <div>
          <Link href="/" className={styles.homeLink}><ArrowLeft size={16} aria-hidden="true" /> Back to home</Link>
          <h1 id="projects-title">
            {activeView === "map"
              ? "Floor map"
              : activeView === "rules"
                ? "Voting guide"
                : activeView === "awards"
                  ? "Awards"
                  : "Capstone projects"}
          </h1>
          <p className={styles.introDescription}>
            {activeView === "map"
              ? "Locate capstone booths across the exhibition hall."
              : activeView === "rules"
                ? "How physical bingo cards and award stubs work at the booths."
                : activeView === "awards"
                  ? "Six award categories open for community voting."
                  : "Find a group, visit their booth, and meet the people behind the project."}
          </p>
        </div>
        <div className={styles.introAside}>
          <div className={styles.stats}>
            <p><strong>{publicBooths.length}</strong><span>groups</span></p>
            <p><strong>{publicAwards.length}</strong><span>awards</span></p>
          </div>
        </div>
      </section>

      <BoothDirectory key={activeView} booths={publicBooths} awards={publicAwards} programCodes={publicProgramCodes} activeView={activeView} />

      <footer className={styles.footer}>
        <p>University of Caloocan City <span>Computer Studies Department</span></p>
        {activeView !== "rules" && (
          <Link href="/projects?view=rules">New to the showcase? Read the voting guide <ArrowUpRight size={16} aria-hidden="true" /></Link>
        )}
      </footer>
    </main>
  );
}
