import { redirect } from "next/navigation";
import { Query } from "node-appwrite";
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
  readEventConfigRow,
  type AwardRow,
  type BoothAwardTallyRow,
  type BoothRow,
} from "@/lib/db/tablesdb";
import { getCurrentUser } from "@/lib/auth/session";
import { AwardsStage, type StageAwardData } from "@/components/presentation/awards-stage";
import theme from "@/components/public/public-theme.module.css";
import { publicFontVariables } from "../public-fonts";

export const dynamic = "force-dynamic";

export default async function PresentationPage() {

  const session = await getCurrentUser();
  if (!session || session.role !== "ADMIN") {
    redirect("/login?redirect=/presentation");
  }

  const [config, awards, booths, tallies] = await Promise.all([
    readEventConfigRow(getTablesDB(), getCoreDatabaseId()),
    listAllRows<AwardRow>(CORE_TABLES.AWARDS, [
      Query.equal("isActive", true),
      Query.orderAsc("slotNumber"),
    ]),
    listAllRows<BoothRow>(CORE_TABLES.BOOTHS),
    listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES),
  ]);

  const boothMap = new Map(booths.map((b) => [b.$id, b]));

  const stageAwards: StageAwardData[] = awards.map((award) => {
    const tallyMap = new Map<string, number>();
    for (const tally of tallies) {
      if (tally.awardId === award.$id && tally.voteCount > 0) {
        tallyMap.set(tally.boothId, (tallyMap.get(tally.boothId) || 0) + tally.voteCount);
      }
    }

    const votedBooths = Array.from(tallyMap.entries()).map(([boothId, count]) => {
      const b = boothMap.get(boothId);
      return {
        boothCode: b?.code || "CS-??",
        projectTitle: b?.projectTitle || "Unknown Capstone",
        category: b?.capstoneCategory || "General",
        tableNumber: b?.tableNumber || null,
        teamMembers: b?.teamMembers || null,
        votes: count,
      };
    });

    return {
      id: award.$id,
      slotNumber: award.slotNumber,
      title: award.title,
      description: award.description,
      booths: votedBooths,
    };
  });

  return (
    <div className={`${publicFontVariables} ${theme.theme} flex flex-col`}>
      <main className="flex-1 max-w-7xl 2xl:max-w-[112rem] mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 stage-short:py-4">
        <AwardsStage awards={stageAwards} initialVotingOpen={config?.isVotingOpen ?? true} />
      </main>
    </div>
  );
}
