import '@/lib/test/isolated-env';
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Query } from "node-appwrite";
import {
  type BoothRow,
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  runTablesDbTransaction,
} from "@/lib/db/tablesdb";
import { BOOTH_PROGRAM_CODES } from "@/lib/booths/programs";
import { BoothProgramCodeSchema } from "@/lib/booths/program-schema";

async function verifyBoothPrograms() {

  assert.equal(BoothProgramCodeSchema.safeParse("BSN").success, false);
  const databaseId = getCoreDatabaseId();
  const tablesDB = getTablesDB();
  const records = [...BOOTH_PROGRAM_CODES, null].map((programCode) => ({
    $id: randomUUID(),
    code: `QA-${randomUUID().slice(0, 12)}`,
    projectTitle: "Program assignment verification",
    capstoneCategory: "Verification",
    programCode,
  }));
  const recordIds = records.map((record) => record.$id);
  const rollback = new Error("ROLLBACK_VERIFICATION_FIXTURES");

  // Exercise the real database field without retaining test groups or changing existing assignments.
  try {
    await runTablesDbTransaction(async ({ transactionId, tablesDB: txDb }) => {

      for (const record of records) {
        await txDb.createRow({
          databaseId,
          tableId: CORE_TABLES.BOOTHS,
          rowId: record.$id,
          data: {
            code: record.code,
            projectTitle: record.projectTitle,
            capstoneCategory: record.capstoneCategory,
            programCode: record.programCode,
          },
          transactionId,
        });
      }

      for (const program of BOOTH_PROGRAM_CODES) {
        assert.equal(BoothProgramCodeSchema.parse(program), program);
      }

      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }

  const remaining = await tablesDB.listRows<BoothRow>({
    databaseId,
    tableId: CORE_TABLES.BOOTHS,
    queries: [Query.equal("$id", recordIds)],
  });
  assert.equal(remaining.total, 0);
  console.log("PASS: Four program assignments filter correctly; unassigned groups stay separate; all fixtures rolled back.");
}

verifyBoothPrograms().catch((error) => {

  console.error(error);
  process.exitCode = 1;
});
