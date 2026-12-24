export type PointAllocation = 1 | 2 | 3 | 4 | 5;
export type ReleaseVersion = `V${number}.${number}.${number}`;

export interface MinorChangeItem {
  description: string;
  points: PointAllocation; // 1 to 5 points
  type: 'fix' | 'feature' | 'perf' | 'security';
}

export interface ContributorItem {
  name: string; // First name or display name
  githubUsername: string; // GitHub username without @
  role?: string;
}

export interface VersionRelease {
  version: ReleaseVersion;
  releaseDate: string;
  title: string;
  isLatest: boolean;
  majorHighlights: string[];
  minorChanges: MinorChangeItem[];
  contributors: ContributorItem[];
}

export const SYSTEM_RELEASES: VersionRelease[] = [
  {
    version: "V1.0.152",
    releaseDate: "December 24, 2026",
    title: "Voided Cards, Refunds & Booth Accounts",
    isLatest: true,
    majorHighlights: [
      "Votes from a voided card no longer count. Restoring the card brings them back.",
      "The booth camera waits until one stub is alone in view, so it does not pick a neighbour.",
      "Administrators can refund a voided card, and the desk totals follow.",
      "Administrators can correct a booth account's email or remove a teammate's account.",
      "An ended session no longer loses what a booth or sales desk typed.",
    ],
    minorChanges: [
      {
        description: "Votes from a voided card no longer count, and restoring the card brings them back",
        points: 4,
        type: "fix",
      },
      {
        description: "Only booth accounts can record votes; administrators see booth tallies without the scanner",
        points: 3,
        type: "security",
      },
      {
        description: "Administrators can remove a teammate's booth account, which signs that person out at once",
        points: 3,
        type: "feature",
      },
      {
        description: "Administrators can record a refund for a voided card, which lowers the desk totals and keeps the card void",
        points: 3,
        type: "feature",
      },
      {
        description: "Administrators can change a booth account's sign-in email, the lead's included, without touching its votes",
        points: 3,
        type: "feature",
      },
      {
        description: "Booth logos must be real PNG or JPEG files, and a failed upload is reported instead of saved",
        points: 3,
        type: "fix",
      },
      {
        description: "The booth camera reads only the square on screen and accepts a stub only when it is the only code in view",
        points: 3,
        type: "fix",
      },
      {
        description: "Booth and desk entries survive an ended session, and a refused stub says why and what to do next",
        points: 3,
        type: "fix",
      },
      {
        description: "Production warns about logos that will not print and asks before starting a second batch",
        points: 2,
        type: "fix",
      },
      {
        description: "Unsaved booth details survive switching tabs, leaving the page asks first, and duplicate program names are refused",
        points: 2,
        type: "fix",
      },
      {
        description: "The card checker says when all six stubs are used or voting is closed",
        points: 2,
        type: "fix",
      },
      {
        description: "The awards screen warns while voting is open and is easier to read from a distance",
        points: 2,
        type: "fix",
      },
      {
        description: "The winner and the vote counts fit on one screen on hall projectors",
        points: 2,
        type: "fix",
      },
      {
        description: "Sign-in says when the service itself is down, and long emails show whole on phones",
        points: 2,
        type: "fix",
      },
      {
        description: "Audit entries name what changed, and phone lists show whole serial ranges and names",
        points: 2,
        type: "fix",
      },
      {
        description: "Too many wrong passwords now lock sign-in for 2 minutes instead of 5",
        points: 1,
        type: "feature",
      },
      {
        description: "Keyboard focus returns to an event switch after it saves",
        points: 1,
        type: "fix",
      },
    ],
    contributors: [
      {
        name: "Daniel",
        githubUsername: "ItsMeYourNightmare",
        role: "Repository Owner & Lead Systems Architect",
      },
    ],
  },
  {
    version: "V1.0.111",
    releaseDate: "December 23, 2026",
    title: "Clear Results, Payments & Scanning",
    isLatest: false,
    majorHighlights: [
      "Tied booths share a place on the awards screen, so the organizers can see the tie and decide.",
      "Every card sale records cash, GCash or free, and the desk totals survive a reload.",
      "Holding a stub in front of the camera counts it once and keeps the accepted result on screen.",
      "Adding a booth can no longer replace one that already exists.",
    ],
    minorChanges: [
      {
        description: "Award titles must be different from each other, and equal vote counts now share a place on the presentation, the leaderboard and the exports",
        points: 4,
        type: "fix",
      },
      {
        description: "Each sale stores its payment method and amount, and desk totals for the day come from saved sales",
        points: 4,
        type: "feature",
      },
      {
        description: "The booth camera no longer resubmits a stub that is still in view, so an accepted vote stays on screen",
        points: 3,
        type: "fix",
      },
      {
        description: "Failed staff actions show what went wrong, and an ended session leads to sign-in",
        points: 3,
        type: "fix",
      },
      {
        description: "Add booth refuses a code that is already used instead of replacing that booth",
        points: 3,
        type: "fix",
      },
      {
        description: "Registration search shows only matching sales, and scanned stubs queue their own card",
        points: 3,
        type: "fix",
      },
      {
        description: "Stub serials can be typed in any letter case, and voided cards are named as voided",
        points: 3,
        type: "fix",
      },
      {
        description: "Saved print batches always open their own PDF with booth logos, and any serial finds its batch",
        points: 3,
        type: "fix",
      },
      {
        description: "Database setup and seeding refuse the live project unless told otherwise",
        points: 2,
        type: "security",
      },
      {
        description: "Added a page for wrong addresses, clearer keyboard focus and tidier phone headers",
        points: 2,
        type: "fix",
      },
    ],
    contributors: [
      {
        name: "Daniel",
        githubUsername: "ItsMeYourNightmare",
        role: "Repository Owner & Lead Systems Architect",
      },
    ],
  },
  {
    version: "V1.0.81",
    releaseDate: "December 11, 2026",
    title: "Event-Day Speed & Capacity",
    isLatest: false,
    majorHighlights: [
      "Votes and card sales now finish in about a third of the database round trips, so scanners and registration desks respond faster at peak.",
      "Booth scanners update their tally the moment a vote is accepted and only receive their own booth's live votes.",
      "The public home, project directory and card check pages load less JavaScript and no longer read the database on every visit.",
      "The project directory stays usable during a database outage instead of showing an error.",
      "Staff dashboards refresh in coalesced bursts instead of once per vote across the venue.",
    ],
    minorChanges: [
      {
        description: "Vote redemption runs its precondition reads in parallel and stages every write in one batched transaction call; the live broadcast no longer delays the scanner",
        points: 4,
        type: "perf",
      },
      {
        description: "Registration bind reads cards, stubs and counters in parallel and stages the whole sale in one batched transaction call",
        points: 4,
        type: "perf",
      },
      {
        description: "Stopped re-running the unread leaderboard snapshot function on every vote",
        points: 3,
        type: "perf",
      },
      {
        description: "Cached the public booth, award and program catalog with admin-triggered invalidation, prerendered static public pages, and added a degraded /projects state",
        points: 4,
        type: "perf",
      },
      {
        description: "Lighter exhibitor tally, admin stats and cashier history reads with column selection, bounded lists, and two new indexes",
        points: 3,
        type: "perf",
      },
      {
        description: "Throttled Realtime-driven refetches on staff screens and applied accepted votes to the scanner tally from the vote response",
        points: 4,
        type: "perf",
      },
      {
        description: "Filtered scanner vote subscriptions to the scanner's booth on the server and removed the per-vote audit broadcast",
        points: 4,
        type: "perf",
      },
      {
        description: "Removed zod from the public bundle, loaded the QR decoder on first use, and switched public animations to LazyMotion",
        points: 3,
        type: "perf",
      },
    ],
    contributors: [
      {
        name: "Daniel",
        githubUsername: "ItsMeYourNightmare",
        role: "Repository Owner & Lead Systems Architect",
      },
    ],
  },
  {
    version: "V1.0.52",
    releaseDate: "November 17, 2026",
    title: "Mobile Usability Polish, Security Updates & Appwrite Cloud Upgrades",
    isLatest: false,
    majorHighlights: [
      "Upgraded core web framework and security dependencies with zero known vulnerabilities.",
      "Migrated event data, live vote updates, and PDF storage onto Appwrite Cloud Pro.",
      "Improved booth scanner duplicate-vote detection so already-used stubs warn exhibitors immediately.",
      "Added Admin audit log exports and live academic program sync across registration and the project directory.",
      "Improved mobile touch targets (44x44px), legible 16px+ form inputs, and high-contrast monochrome styling across all portals.",
    ],
    minorChanges: [
      {
        description: "Upgraded Next.js, Zod, Appwrite SDKs, Tailwind CSS, and TypeScript with zero security audit vulnerabilities",
        points: 5,
        type: "security",
      },
      {
        description: "Cleared exhibitor pendingScanRef on scan success so consecutive duplicate stub scans return HTTP 409 TICKET_ALREADY_REDEEMED",
        points: 4,
        type: "fix",
      },
      {
        description: "Added AuditLog CSV export endpoint (type=audit) and wired Admin Audit Trail and Data Exports actions",
        points: 3,
        type: "feature",
      },
      {
        description: "Enforced 44x44px mobile touch targets, 16px+ input sizes across FHD portrait viewports, monochrome states, and accessible contrast",
        points: 3,
        type: "fix",
      },
      {
        description: "Synchronized dynamically created academic programs across Admin Booth Management and the public /projects directory",
        points: 2,
        type: "fix",
      },
      {
        description: "Modernized multi-agent Puppeteer browser QA suite (3-viewport matrix) and WebSocket integration mocks",
        points: 2,
        type: "fix",
      },
    ],
    contributors: [
      {
        name: "Daniel",
        githubUsername: "ItsMeYourNightmare",
        role: "Repository Owner & Lead Systems Architect",
      },
    ],
  },
  {
    version: "V1.0.33",
    releaseDate: "October 20, 2026",
    title: "52-Booth Production Grid Architecture & Master QR Centering",
    isLatest: false,
    majorHighlights: [
      "Production-wide expansion to 52 capstone booths (CS-01 to CS-52) across an 8x7 matrix without unused cells.",
      "Maximized 2x2 Master QR center block (44.5pt / 1.57cm) with bilateral alignment and enhanced camera acquisition.",
      "Prominent 30% enlarged CSD department heading (7.8pt Helvetica-Bold) with clean monospaced card serial.",
      "Removed legacy labels (MASTER QR, bottom gray CSD, prototype annotations) for a cleaner layout.",
      "Full synchronization across the printable PDF card layout, Appwrite Cloud Functions, database seed, and Admin preview.",
    ],
    minorChanges: [
      {
        description: "Re-engineered bingo grid layout to 8 columns x 7 rows for exact 52-booth capacity and 2x2 center clearing",
        points: 4,
        type: "feature",
      },
      {
        description: "Enlarged Master QR to 44.5pt with 3-tier vertical stack featuring bold CSD title and clean serial code",
        points: 3,
        type: "feature",
      },
      {
        description: "Synchronized Appwrite Cloud Function generator and Admin Workspace SVG preview to match production geometry",
        points: 3,
        type: "feature",
      },
      {
        description: "Expanded database seed and schema mappings to initialize and track 52 capstone booths in PostgreSQL",
        points: 2,
        type: "feature",
      },
      {
        description: "Updated regression test assertions to validate full 52-booth O(1) grid mapping and PDF rendering",
        points: 2,
        type: "fix",
      },
    ],
    contributors: [
      {
        name: "Daniel",
        githubUsername: "ItsMeYourNightmare",
        role: "Repository Owner & Lead Systems Architect",
      },
    ],
  },
  {
    version: "V1.0.19",
    releaseDate: "October 20, 2026",
    title: "Registration Lifecycle Gate, Admin Workspace Ergonomics & Booth Programs",
    isLatest: false,
    majorHighlights: [
      "Dynamic Event Registration Gate with administrative pause/resume toggle and immediate POS blocking.",
      "Admin Workspace ergonomics overhaul with persistent collapsible sidebar, mobile slide-out drawer, and unified h-16 headers.",
      "Academic Program filtering and Booth management enhancements supporting BSIT, BSCS, ACT, and BSEMC curricula.",
      "Card Inspector directory explorer with live status telemetry, buyer attribution, and card lifecycle timeline.",
      "Permanent deprecation of batch activation endpoint in favor of exclusive sequential cashier desk POS binding.",
    ],
    minorChanges: [
      {
        description: "Enforced isRegistrationOpen gating across registration bind API and cashier POS UI with real-time WebSocket broadcasting",
        points: 5,
        type: "security",
      },
      {
        description: "Implemented persistent collapsible desktop sidebar and mobile slide-out drawer navigation with scroll locking",
        points: 4,
        type: "feature",
      },
      {
        description: "Permanently deprecated batch card activation endpoint and enforced exclusive atomic cashier desk POS binding",
        points: 4,
        type: "security",
      },
      {
        description: "Added programCode schema field, database migration, and bulk booth upload route handler with academic filtering",
        points: 3,
        type: "feature",
      },
      {
        description: "Engineered comprehensive adversarial stress test suites for registration flapping and voting concurrency",
        points: 3,
        type: "fix",
      },
    ],
    contributors: [
      {
        name: "Daniel",
        githubUsername: "ItsMeYourNightmare",
        role: "Repository Owner & Lead Systems Architect",
      },
    ],
  },
  {
    version: "V1.0.0",
    releaseDate: "October 19, 2026",
    title: "Initial Public Production Release & Security Hardening",
    isLatest: false,
    majorHighlights: [
      "Production Deployment on Appwrite Sites with automated CI/CD pipeline and multi-dyno scaling.",
      "Comprehensive Security Hardening across 16 audited AppSec/OWASP vectors including in-memory HMAC verification.",
      "Full Serverless Cloud Functions integration for PDF generation, idempotency cleanup, and real-time leaderboard caching.",
      "Mobile-First Exhibitor Scanner optimized for 360px-430px handheld viewports and dim event lighting.",
      "Deterministic 3-tier versioning system with point-based patch tracking (1 to 5 pts) and contributor attribution.",
    ],
    minorChanges: [
      {
        description: "Enforced in-memory HMAC-SHA256 signature and PIN verification before database queries",
        points: 5,
        type: "security",
      },
      {
        description: "Implemented Appwrite Realtime WebSocket broadcasting for live tallies and batch creation",
        points: 5,
        type: "feature",
      },
      {
        description: "Added sequential card binding and registration counter demographic collection",
        points: 4,
        type: "feature",
      },
      {
        description: "Migrated serverless functions deploy script to native HTTP fetch bypassing undici incompatibility",
        points: 3,
        type: "fix",
      },
      {
        description: "Relocated site bundle archiving to system temp directory resolving tar directory mutation errors",
        points: 3,
        type: "fix",
      },
      {
        description: "Optimized live stage tally queries utilizing PostgreSQL groupBy aggregation",
        points: 2,
        type: "perf",
      },
      {
        description: "Hardened session cookies with HttpOnly, SameSite=Lax, and strict route middleware isolation",
        points: 2,
        type: "security",
      },
    ],
    contributors: [
      {
        name: "Daniel",
        githubUsername: "ItsMeYourNightmare",
        role: "Repository Owner & Lead Systems Architect",
      },
    ],
  },
];

export function getLatestRelease(): VersionRelease {
  return SYSTEM_RELEASES[0];
}

export function getAllReleases(): VersionRelease[] {
  return SYSTEM_RELEASES;
}

export function getReleaseByVersion(version: string): VersionRelease | undefined {
  return SYSTEM_RELEASES.find((r) => r.version.toLowerCase() === version.toLowerCase());
}
