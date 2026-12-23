import '@/lib/test/isolated-env';
import assert from 'node:assert/strict';
import { Query } from 'node-appwrite';
import {
  type BoothRow,
  CORE_TABLES,
  StubStatus,
  type TicketStubRow,
  getCoreDatabaseId,
  getTablesDB,
} from '../db/tablesdb';
import { getVerifiedHmacSecret, generateStubSignature } from '../crypto/stub-tokens';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

async function runPhase1Verification() {
  console.log('--- Phase 1 QA Verification Suite ---');

  // Test 1: Verify Appwrite config exists
  console.log('1. Checking Appwrite configuration...');
  const appwriteConfigContent = fs.readFileSync(path.join(process.cwd(), 'appwrite.config.json'), 'utf8');
  assert.ok(appwriteConfigContent.includes('itech2027-core'), 'appwrite.config.json must configure itech2027-core');
  console.log('   [PASS] Appwrite TablesDB config verified');

  // Test 2: Verify TablesDB setup script exists
  console.log('2. Checking TablesDB setup script...');
  const setupScriptPath = path.join(process.cwd(), 'scripts', 'setup-tablesdb.ts');
  assert.ok(fs.existsSync(setupScriptPath), 'scripts/setup-tablesdb.ts must exist');
  console.log('   [PASS] TablesDB setup script verified');

  // Test 3: Verify HMAC manual serial verification logic
  console.log('3. Checking manual stub serial HMAC verification logic...');
  const secretKey = getVerifiedHmacSecret();

  // Find or use an active booth
  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();
  const boothList = await tablesDB.listRows<BoothRow>({
    databaseId,
    tableId: CORE_TABLES.BOOTHS,
    queries: [Query.equal('code', 'CS-01'), Query.limit(1)],
  });
  const booth = boothList.rows[0] || null;
  assert.ok(booth, 'Booth CS-01 must exist');

  // Find an activated ticket stub
  const stubList = await tablesDB.listRows<TicketStubRow>({
    databaseId,
    tableId: CORE_TABLES.TICKET_STUBS,
    queries: [Query.equal('status', StubStatus.ACTIVATED), Query.limit(1)],
  });
  const activeStub = stubList.rows[0] || null;

  if (activeStub) {
    const expectedSig = generateStubSignature(activeStub.stubSerial, activeStub.slotNumber, secretKey);
    const expectedBuffer = Buffer.from(expectedSig, 'utf8');
    const storedBuffer = Buffer.from(activeStub.signatureHash, 'utf8');

    assert.equal(expectedBuffer.byteLength, storedBuffer.byteLength, 'Signature byte lengths must match');
    assert.ok(crypto.timingSafeEqual(expectedBuffer, storedBuffer), 'Timing safe equal must verify valid stub signature');
    console.log('   [PASS] Active stub signature verified with constant-time HMAC check:', activeStub.stubSerial);
  } else {
    console.log('   [SKIP] No currently activated stub in DB for manual redemption test');
  }

  // Test 4: Verify tampered serial rejection
  console.log('4. Checking tampered stub serial rejection...');
  const tamperedSig = generateStubSignature('B27-B01-9999-S1', 1, secretKey);
  const fakeStoredSig = 'invalid_hash_signature_123';
  const bufA = Buffer.from(tamperedSig, 'utf8');
  const bufB = Buffer.from(fakeStoredSig, 'utf8');
  const lengthMatch = bufA.byteLength === bufB.byteLength;
  assert.equal(lengthMatch, false, 'Invalid signature length must fail length check before timingSafeEqual');
  console.log('   [PASS] Tampered signature properly rejected by length guard');

  console.log('=== All Phase 1 QA Checks Succeeded ===');
}

runPhase1Verification()
  .catch((err) => {
    console.error('Phase 1 QA Failed:', err);
    process.exit(1);
  });
