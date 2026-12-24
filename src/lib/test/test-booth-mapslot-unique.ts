import '@/lib/test/isolated-env';
import assert from "node:assert/strict";
import { ID, Query } from "node-appwrite";
import {
  type BoothRow,
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isUniqueViolationError,
} from "@/lib/db/tablesdb";

async function runEmpiricalMapSlotUniqueTest() {
  console.log("=== EMPIRICAL TEST: Booth.mapSlot Unique Constraint in TablesDB ===");

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();
  const testCode1 = "TEST-M1-BOOTH-01";
  const testCode2 = "TEST-M1-BOOTH-02";
  const testCode3 = "TEST-M1-BOOTH-03";
  const testSlot = "BOX-CHALLENGE-99";

  // Pre-cleanup in case of prior aborted run
  await tablesDB.deleteRows({
    databaseId,
    tableId: CORE_TABLES.BOOTHS,
    queries: [Query.equal("code", [testCode1, testCode2, testCode3])],
  });

  try {
    // 1. Create Booth 1 with mapSlot
    console.log("1. Creating Booth 1 with mapSlot:", testSlot);
    const booth1 = await tablesDB.createRow<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      rowId: ID.unique(),
      data: {
        code: testCode1,
        projectTitle: "Empirical Test Project 1",
        capstoneCategory: "SOFTWARE_DEVELOPMENT",
        description: "Test synopsis 1",
        websiteUrl: "https://example.com/project-1",
        coverUrl: "https://example.com/cover-1.jpg",
        mapSlot: testSlot,
        programCode: null,
        teamMembers: null,
        tableNumber: null,
        logoUrl: null,
      },
    });
    assert.equal(booth1.mapSlot, testSlot);
    console.log("   Booth 1 created successfully with ID:", booth1.$id);

    // 2. Attempt to create Booth 2 with DUPLICATE mapSlot
    console.log("2. Attempting to create Booth 2 with duplicate mapSlot:", testSlot);
    let duplicateCreateFailed = false;
    try {
      await tablesDB.createRow({
        databaseId,
        tableId: CORE_TABLES.BOOTHS,
        rowId: ID.unique(),
        data: {
          code: testCode2,
          projectTitle: "Empirical Test Project 2",
          capstoneCategory: "SOFTWARE_DEVELOPMENT",
          mapSlot: testSlot,
        },
      });
    } catch (error) {
      if (isUniqueViolationError(error)) {
        duplicateCreateFailed = true;
        console.log("   Captured expected TablesDB unique constraint violation on create");
      } else {
        throw error;
      }
    }
    assert.equal(duplicateCreateFailed, true, "Database MUST reject duplicate mapSlot on insert");

    // 3. Create Booth 2 with null mapSlot
    console.log("3. Creating Booth 2 with mapSlot = null");
    const booth2 = await tablesDB.createRow<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      rowId: ID.unique(),
      data: {
        code: testCode2,
        projectTitle: "Empirical Test Project 2",
        capstoneCategory: "SOFTWARE_DEVELOPMENT",
        description: null,
        websiteUrl: null,
        coverUrl: null,
        mapSlot: null,
        programCode: null,
        teamMembers: null,
        tableNumber: null,
        logoUrl: null,
      },
    });
    assert.equal(booth2.mapSlot, null);
    console.log("   Booth 2 created successfully with mapSlot = null");

    // 4. Attempt to UPDATE Booth 2 to the same mapSlot as Booth 1
    console.log("4. Attempting to update Booth 2 to existing mapSlot:", testSlot);
    let duplicateUpdateFailed = false;
    try {
      await tablesDB.updateRow<BoothRow>({
        databaseId,
        tableId: CORE_TABLES.BOOTHS,
        rowId: booth2.$id,
        data: { mapSlot: testSlot },
      });
    } catch (error) {
      if (isUniqueViolationError(error)) {
        duplicateUpdateFailed = true;
        console.log("   Update correctly rejected with TablesDB unique constraint violation");
      } else {
        throw error;
      }
    }
    assert.equal(duplicateUpdateFailed, true, "Database MUST reject update setting mapSlot to existing occupied slot");

    // 5. Test Multiple NULLs allowed
    console.log("5. Testing multiple NULL mapSlot records");
    const booth3 = await tablesDB.createRow<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      rowId: ID.unique(),
      data: {
        code: testCode3,
        projectTitle: "Empirical Test Project 3",
        capstoneCategory: "SOFTWARE_DEVELOPMENT",
        description: null,
        websiteUrl: null,
        coverUrl: null,
        mapSlot: null,
        programCode: null,
        teamMembers: null,
        tableNumber: null,
        logoUrl: null,
      },
    });
    assert.equal(booth3.mapSlot, null);
    console.log("   Booth 3 created successfully with mapSlot = null (Multiple NULLs permitted)");

    // 6. Release slot from Booth 1 and reassign to Booth 2
    console.log("6. Clearing mapSlot on Booth 1 and reassigning to Booth 2");
    await tablesDB.updateRow({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      rowId: booth1.$id,
      data: { mapSlot: null },
    });
    const updatedBooth2 = await tablesDB.updateRow<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      rowId: booth2.$id,
      data: { mapSlot: testSlot },
    });
    assert.equal(updatedBooth2.mapSlot, testSlot);
    console.log("   Booth 2 successfully claimed mapSlot after Booth 1 released it");

    console.log("=== EMPIRICAL TEST PASSED: Booth.mapSlot unique constraint strictly enforced by TablesDB ===");
  } finally {
    // Teardown / Cleanup
    console.log("Cleaning up test booths...");
    const deleteResult = await tablesDB.deleteRows({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      queries: [Query.equal("code", [testCode1, testCode2, testCode3])],
    });
    console.log(`Cleaned up ${deleteResult.total} test booth records.`);
  }
}

runEmpiricalMapSlotUniqueTest().catch((error) => {
  console.error("EMPIRICAL TEST FAILED:", error);
  process.exitCode = 1;
});
