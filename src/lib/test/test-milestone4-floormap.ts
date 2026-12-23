import '@/lib/test/isolated-env';
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ID, Query } from "node-appwrite";
import { MapSlotSchema } from "@/lib/booths/map-slot-schema";
import { MAP_SLOTS } from "@/lib/booths/map-slots";
import {
  type BoothRow,
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
} from "@/lib/db/tablesdb";

async function runMilestone4FloorMapTests() {
  console.log("=== RUNNING MILESTONE 4: 52-BOX VENUE FLOOR MAP & SHOWCASE VERIFICATION ===");

  // 1. Verify the shared slot list and its validation
  console.log("1. Testing the 52 map slots and their validation...");
  assert.equal(MAP_SLOTS.length, 52, "Must have exactly 52 slots");

  for (const slot of MAP_SLOTS) {
    assert.ok(MapSlotSchema.safeParse(slot).success, `Slot ${slot} must pass validation`);
  }

  // Verify invalid slot formats are strictly rejected
  const invalidSlots = ["BOX-00", "BOX-53", "BOX-99", "BOX-1", "box-01", "SLOT-01", "BOX-400", ""];
  for (const invalid of invalidSlots) {
    assert.equal(MapSlotSchema.safeParse(invalid).success, false, `Invalid slot '${invalid}' must be rejected`);
  }

  // Row distribution verification
  const row1 = MAP_SLOTS.slice(0, 10);
  const row2 = MAP_SLOTS.slice(10, 20);
  const row3 = MAP_SLOTS.slice(20, 30);
  const row4 = MAP_SLOTS.slice(30, 40);

  assert.equal(row1[0], "BOX-01");
  assert.equal(row1[9], "BOX-10");
  assert.equal(row2[0], "BOX-11");
  assert.equal(row2[9], "BOX-20");
  assert.equal(row3[0], "BOX-21");
  assert.equal(row3[9], "BOX-30");
  assert.equal(row4[0], "BOX-31");
  assert.equal(row4[9], "BOX-40");
  console.log("   52-box geometry & validation assertions passed.");

  // 2. Test Database Persistence & Collision Verification
  console.log("2. Testing DB slot collision & assignment lifecycle...");
  const testCodeA = "M4-TEST-CS-01";
  const testCodeB = "M4-TEST-CS-02";
  const testSlot = "BOX-18";

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  // Pre-cleanup
  await tablesDB.deleteRows({
    databaseId,
    tableId: CORE_TABLES.BOOTHS,
    queries: [Query.equal("code", [testCodeA, testCodeB])],
  });

  try {
    // Create booth A with testSlot
    const boothA = await tablesDB.createRow<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      rowId: ID.unique(),
      data: {
        code: testCodeA,
        projectTitle: "M4 Project A",
        capstoneCategory: "SOFTWARE_DEVELOPMENT",
        description: "Innovative edge analytics platform",
        websiteUrl: "https://project-a.example.edu",
        coverUrl: "https://project-a.example.edu/banner.jpg",
        mapSlot: testSlot,
        programCode: null,
        teamMembers: null,
        tableNumber: null,
        logoUrl: null,
      },
    });
    assert.equal(boothA.mapSlot, testSlot);
    assert.equal(boothA.description, "Innovative edge analytics platform");
    assert.equal(boothA.websiteUrl, "https://project-a.example.edu");
    assert.equal(boothA.coverUrl, "https://project-a.example.edu/banner.jpg");

    // Collision check logic simulation (same as API route)
    const occupiedList = await tablesDB.listRows<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      queries: [Query.equal("mapSlot", testSlot), Query.notEqual("code", testCodeB), Query.limit(1)],
    });
    const existingOccupied = occupiedList.rows[0] || null;
    assert.ok(existingOccupied, "Collision detector must detect existing occupied slot");
    assert.equal(existingOccupied?.code, testCodeA);

    // Same booth re-assignment should NOT be detected as a collision
    const sameBoothList = await tablesDB.listRows<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      queries: [Query.equal("mapSlot", testSlot), Query.notEqual("code", testCodeA), Query.limit(1)],
    });
    const sameBoothCheck = sameBoothList.rows[0] || null;
    assert.equal(sameBoothCheck, null, "Same booth retaining its slot is not a collision");

    // Release slot from Booth A
    await tablesDB.updateRow({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      rowId: boothA.$id,
      data: { mapSlot: null },
    });

    // Now Booth B can claim testSlot
    const boothB = await tablesDB.createRow<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      rowId: ID.unique(),
      data: {
        code: testCodeB,
        projectTitle: "M4 Project B",
        capstoneCategory: "CYBERSECURITY",
        description: null,
        websiteUrl: null,
        coverUrl: null,
        mapSlot: testSlot,
        programCode: null,
        teamMembers: null,
        tableNumber: null,
        logoUrl: null,
      },
    });
    assert.equal(boothB.mapSlot, testSlot);
    console.log("   DB slot assignment and collision checks passed.");
  } finally {
    await tablesDB.deleteRows({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      queries: [Query.equal("code", [testCodeA, testCodeB])],
    });
  }

  // 3. Governance Audit: ZERO emojis & ZERO illegal background fills
  console.log("3. Auditing UI files for governance rules (zero emoji, zero background color fills)...");
  const filesToAudit = [
    path.join(process.cwd(), "src/components/public/venue-floor-map.tsx"),
    path.join(process.cwd(), "src/components/public/booth-directory.tsx"),
    path.join(process.cwd(), "src/components/admin/booth-management-card.tsx"),
    path.join(process.cwd(), "src/components/exhibitor/booth-configuration.tsx"),
    path.join(process.cwd(), "src/app/api/admin/booths/route.ts"),
    path.join(process.cwd(), "src/app/projects/page.tsx"),
  ];

  // Regex for unicode emojis
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

  // Regex for illegal background colored fills (e.g. bg-blue-100, bg-red-50, etc.)
  const illegalBgRegex = /\bbg-(?:blue|red|green|emerald|yellow|amber|purple|indigo|pink|rose|cyan|teal|orange)-(?:50|100|200|300|400|500|600|700|800|900)\b/;

  for (const filePath of filesToAudit) {
    assert.ok(fs.existsSync(filePath), `File must exist: ${filePath}`);
    const content = fs.readFileSync(filePath, "utf-8");

    const emojiMatch = content.match(emojiRegex);
    assert.equal(
      emojiMatch,
      null,
      `File ${path.basename(filePath)} contains forbidden emoji: ${emojiMatch?.[0]}`
    );

    const bgMatch = content.match(illegalBgRegex);
    assert.equal(
      bgMatch,
      null,
      `File ${path.basename(filePath)} contains illegal background color fill: ${bgMatch?.[0]}`
    );
  }
  console.log("   Governance audit passed: ZERO emojis, ZERO illegal background color fills.");

  console.log("=== ALL MILESTONE 4 FLOOR MAP & SHOWCASE TESTS PASSED ===");
}

runMilestone4FloorMapTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exitCode = 1;
});
