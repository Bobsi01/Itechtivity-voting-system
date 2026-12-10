import Link from "next/link";
import type { Metadata } from "next";
import { RotateCcw } from "lucide-react";
import { readPublicCatalog, type PublicCatalog } from "@/lib/cache/reference-data";
import { BoothDirectory, type PublicBoothItem, type PublicAwardItem } from "@/components/public/booth-directory";
import { Wordmark } from "@/components/public/wordmark";
import { PublicMenu } from "@/components/public/public-menu";
import theme from "@/components/public/public-theme.module.css";
import { publicFontVariables } from "../public-fonts";
import styles from "./projects.module.css";
import { MotionProvider } from "@/components/public/motion-provider";

export const metadata: Metadata = {
  title: "Capstone Projects | Itechtivity 2027",
  description: "Browse the Itechtivity capstone exhibition. Find projects, teams, booth locations, and award categories.",
};

// Still rendered per request because the view comes from the query string; the catalog
// itself is cached, so a view no longer reads the database.
export const dynamic = "force-dynamic";

let lastGoodCatalog: PublicCatalog | null = null;

// The directory is the busiest public page, so a database outage or exhausted read quota
// falls back to the last catalog this server saw instead of failing the page.
async function loadCatalog(): Promise<PublicCatalog | null> {

  try {
    lastGoodCatalog = await readPublicCatalog();
    return lastGoodCatalog;
  } catch (error) {
    console.error("[projects] Catalog unavailable; using fallback.", error);
    return lastGoodCatalog;
  }
}

const PROJECT_VIEWS = [
  { id: "directory", label: "Projects", title: "Capstone projects" },
  { id: "map", label: "Floor map", title: "Floor map" },
  { id: "awards", label: "Awards", title: "Awards" },
  { id: "rules", label: "How to vote", title: "How to vote" },
] as const;

type ProjectViewId = (typeof PROJECT_VIEWS)[number]["id"];

function getViewHref(viewId: ProjectViewId): string {

  return viewId === "directory" ? "/projects" : `/projects?view=${viewId}`;
}

function describeView(viewId: ProjectViewId, boothCount: number, awardCount: number): string {

  if (viewId === "map") return "Where each booth stands in the covered court.";
  if (viewId === "awards") return `${awardCount || "Up to six"} awards, each matched to a numbered stub on your card.`;
  if (viewId === "rules") return "Your card, your stickers, and how a stub becomes a vote.";
  return `${boothCount} teams. Search by project, team, program or booth code.`;
}

export default async function ProjectsPage({ searchParams }: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {

  const { view } = await searchParams;
  const activeView = PROJECT_VIEWS.find((item) => item.id === view) ?? PROJECT_VIEWS[0];

  const catalog = await loadCatalog();
  const booths = catalog?.booths ?? [];
  const awards = catalog?.activeAwards ?? [];
  const activePrograms = catalog?.activePrograms ?? [];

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
    <MotionProvider>
      <main className={`${publicFontVariables} ${theme.theme} ${styles.page}`}>
        <header className={styles.masthead}>
          <div className={styles.topRow}>
            <Link href="/" className={styles.homeLink} aria-label="Itechtivity 2027 home"><Wordmark /></Link>
            <PublicMenu currentHref="/projects" />
          </div>
  
          <div className={styles.intro}>
            <h1 id="projects-title">{activeView.title}</h1>
            {catalog && <p>{describeView(activeView.id, publicBooths.length, publicAwards.length)}</p>}
          </div>
        </header>
  
        {/* Kept outside the masthead so it can stay pinned while the list scrolls. */}
        <div className={styles.tabBar}>
          <nav className={styles.tabs} aria-label="Exhibition views">
            {PROJECT_VIEWS.map((item) => (
              <Link
                key={item.id}
                href={getViewHref(item.id)}
                aria-current={activeView.id === item.id ? "page" : undefined}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
  
        <div className={styles.content}>
          {catalog ? (
            <BoothDirectory key={activeView.id} booths={publicBooths} awards={publicAwards} programCodes={publicProgramCodes} activeView={activeView.id} />
          ) : (
            <section className={styles.unavailable} role="status" aria-labelledby="projects-unavailable-title">
              <h2 id="projects-unavailable-title">Projects can&apos;t load right now</h2>
              <p>The project list did not load. Wait a minute, then refresh.</p>
              <a href={getViewHref(activeView.id)} className={theme.primaryAction}>
                <RotateCcw size={18} aria-hidden="true" /> Refresh
              </a>
            </section>
          )}
        </div>
  
        <footer className={styles.footer}>
          <p>University of Caloocan City<span>Computer Studies Department</span></p>
          <nav aria-label="Footer">
            <Link href="/">Event home</Link>
            {activeView.id !== "rules" && <Link href={getViewHref("rules")}>How to vote</Link>}
            <Link href="/validate">Check your card</Link>
          </nav>
        </footer>
      </main>
    </MotionProvider>
  );
}
