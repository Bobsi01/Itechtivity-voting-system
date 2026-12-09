import Link from "next/link";
import { unstable_cache } from "next/cache";
import { ArrowDown, ArrowRight, ArrowUpRight, Presentation } from "lucide-react";
import { Query } from "node-appwrite";
import { CORE_TABLES, listAllRows, type AwardRow, type BoothRow } from "@/lib/db/tablesdb";
import { EVENT_DETAILS } from "@/lib/event/details";
import { AwardStubs, type AwardStubItem } from "@/components/public/award-stubs";
import { HeroBackdrop } from "@/components/public/hero-backdrop";
import { HeroCard } from "@/components/public/hero-card";
import { VotingStory } from "@/components/public/voting-story";
import { Wordmark } from "@/components/public/wordmark";
import theme from "@/components/public/public-theme.module.css";
import { publicFontVariables } from "./public-fonts";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

interface ShowcaseSummary {
  boothCount: number | null;
  awards: AwardStubItem[];
}

// Every landing visit used to read the booth and award tables; caching the summary for a few
// minutes keeps public traffic from draining the database read quota.
const SUMMARY_TTL_SECONDS = 300;

const readShowcaseSummary = unstable_cache(async (): Promise<ShowcaseSummary> => {

  const [booths, awards] = await Promise.all([
    listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [Query.select(["$id"])]),
    listAllRows<AwardRow>(CORE_TABLES.AWARDS, [Query.equal("isActive", true), Query.orderAsc("slotNumber")]),
  ]);

  return {
    boothCount: booths.length,
    awards: awards.map((award) => ({
      id: award.$id,
      slotNumber: award.slotNumber,
      title: award.title,
      description: award.description,
    })),
  };
}, ["landing-showcase-summary"], { revalidate: SUMMARY_TTL_SECONDS });

let lastGoodSummary: ShowcaseSummary | null = null;

// The landing page must still explain the event if the database is unreachable, so a failed
// read falls back to the last summary this server saw, then to generic copy.
async function loadShowcaseSummary(): Promise<ShowcaseSummary> {

  try {
    lastGoodSummary = await readShowcaseSummary();
    return lastGoodSummary;
  } catch (error) {
    console.error("[landing] Showcase summary unavailable; using fallback.", error);
    return lastGoodSummary ?? { boothCount: null, awards: [] };
  }
}

export default async function HomePage() {

  const { boothCount, awards } = await loadShowcaseSummary();
  const boothLabel = boothCount ? `${boothCount} capstone booths` : "Capstone booths";
  const awardLabel = awards.length ? `${awards.length} community awards` : "Community awards";

  return (
    <main className={`${publicFontVariables} ${theme.theme} ${styles.landing}`} id="top">
      <a className={styles.skipLink} href="#about">Skip to content</a>

      <section className={styles.hero} aria-labelledby="hero-title">
        <HeroBackdrop />
        <header className={styles.header}>
          <a href="#top" aria-label="Itechtivity 2027, back to top"><Wordmark className={styles.headerMark} /></a>
          <nav aria-label="Main navigation" className={styles.headerNav}>
            <Link href="/projects">Projects</Link>
            <Link href="/validate" className={styles.wideOnly}>Check card</Link>
          </nav>
        </header>

        <div className={styles.heroBody}>
          <div className={styles.heroCopy}>
            <h1 id="hero-title" className={styles.title} aria-label={`${EVENT_DETAILS.name} ${EVENT_DETAILS.year}`}>
              <span aria-hidden="true" className={styles.titleLine}><span className={theme.dottedI}>I</span>TECH</span>
              <span aria-hidden="true" className={styles.titleLine}>TIVITY</span>
              <span aria-hidden="true" className={styles.titleYear}>{EVENT_DETAILS.year}</span>
            </h1>
            <p className={styles.edition}>
              {EVENT_DETAILS.exhibitEdition} Annual IT Thesis Exhibit and {EVENT_DETAILS.conferenceEdition} IT Research Conference
            </p>

            <dl className={styles.ticket}>
              <div><dt>When</dt><dd>{EVENT_DETAILS.dateLabel}</dd></div>
              <div><dt>Where</dt><dd>{EVENT_DETAILS.venueLabel}, {EVENT_DETAILS.campusLabel}</dd></div>
            </dl>
            {!EVENT_DETAILS.isScheduleFinal && (
              <p className={styles.scheduleNote}>Exact dates will be posted here and on the department page.</p>
            )}

            <div className={styles.heroActions}>
              <Link href="/projects" className={theme.primaryAction}>Explore Capstone Projects <ArrowUpRight size={18} aria-hidden="true" /></Link>
              <a href="#how-to-vote" className={`${theme.secondaryAction} ${styles.onField}`}>How to take part <ArrowDown size={18} aria-hidden="true" /></a>
            </div>
          </div>

          <HeroCard />
        </div>
      </section>

      <section className={styles.about} id="about" aria-labelledby="about-title">
        <span className={styles.editionSticker} aria-hidden="true">{EVENT_DETAILS.exhibitEdition}</span>
        <h2 id="about-title">Capstones out of the lab and into one hall.</h2>
        <p>
          Itechtivity is the yearly exhibit of the {EVENT_DETAILS.department}, {EVENT_DETAILS.campusLabel}. Graduating teams set up booths, demo the
          systems they built, and present their research. The visitors who walk the hall help pick the winners.
        </p>
      </section>

      <section className={styles.program} aria-labelledby="program-title">
        <h2 id="program-title">What you&apos;ll find there</h2>
        <dl className={styles.programList}>
          <div>
            <dt>
              <span className={styles.programToken} aria-hidden="true">
                <span className={styles.miniSticker}>CS-01</span>
                <span className={styles.miniSticker}>CS-26</span>
                <span className={styles.miniSticker}>CS-52</span>
              </span>
              {boothLabel}
            </dt>
            <dd>Working apps, devices and games. Try the demos and talk to the teams that built them.</dd>
          </div>
          <div>
            <dt>
              <span className={styles.programToken} aria-hidden="true"><Presentation size={30} strokeWidth={1.5} /></span>
              The research conference
            </dt>
            <dd>Student researchers present their papers alongside the exhibit.</dd>
          </div>
          <div>
            <dt>
              <span className={`${styles.programToken} ${styles.miniStubs}`} aria-hidden="true">
                {[1, 2, 3, 4, 5, 6].map((slot) => <span key={slot}>{slot}</span>)}
              </span>
              {awardLabel}
            </dt>
            <dd>Decided by visitors, one award stub at a time, scanned at the booths.</dd>
          </div>
        </dl>
      </section>

      <section className={styles.voting} id="how-to-vote" aria-labelledby="voting-title">
        <VotingStory headingId="voting-title" heading="How to take part" idPrefix="take-part-step" />
      </section>

      <section className={styles.awards} aria-labelledby="awards-title">
        <div className={styles.awardsIntro}>
          <h2 id="awards-title">One stub per award</h2>
          <p>Match the slot number on your stub to the award you want to give.</p>
          {awards.length !== 1 && <p className={styles.swipeHint}>Swipe for all {awards.length || 6} <ArrowRight size={16} aria-hidden="true" /></p>}
        </div>
        <AwardStubs awards={awards} />
      </section>

      <section className={styles.closer} aria-labelledby="closer-title">
        <h2 id="closer-title">{boothCount ? `${boothCount} booths. Go meet the teams.` : "Go meet the teams."}</h2>
        <p>Look up every project, its team and its booth before you walk the court.</p>
        <Link href="/projects" className={theme.primaryAction}>Explore Capstone Projects <ArrowUpRight size={18} aria-hidden="true" /></Link>
      </section>

      <footer className={styles.footer}>
        <p><Wordmark /><span>{EVENT_DETAILS.campusLabel}, {EVENT_DETAILS.department}</span></p>
        <nav aria-label="Footer">
          <Link href="/validate">Check your card</Link>
          <Link href="/notifications">System updates</Link>
          <a href="#top">Back to top</a>
        </nav>
      </footer>
    </main>
  );
}
