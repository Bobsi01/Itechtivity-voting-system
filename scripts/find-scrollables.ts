import { Query } from 'node-appwrite';
import {
  CORE_TABLES,
  Role,
  type UserRow,
  getCoreDatabaseId,
  getTablesDB,
} from '@/lib/db/tablesdb';
import puppeteer from 'puppeteer-core';
import { signSession } from '@/lib/auth/session';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function main() {
  const browser = await puppeteer.launch({ executablePath: CHROME_PATH, headless: true });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const tablesDB = getTablesDB();
  const adminResult = await tablesDB.listRows<UserRow>({
    databaseId: getCoreDatabaseId(),
    tableId: CORE_TABLES.USERS,
    queries: [Query.equal('role', Role.ADMIN), Query.limit(1)],
  });
  const adminUser = adminResult.rows[0];
  if (!adminUser) {
    throw new Error('No ADMIN user found in TablesDB');
  }
  const token = signSession({
    userId: adminUser.$id,
    email: adminUser.email,
    fullName: adminUser.fullName,
    role: adminUser.role,
    boothId: adminUser.boothId,
    accountVersion: adminUser.$updatedAt,
  });

  await page.setCookie({
    name: 'itech2027_session',
    value: token,
    domain: 'localhost',
    path: '/',
  });

  await page.goto('http://localhost:3000/admin', { waitUntil: 'networkidle2' });

  // Click Audit Trail
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('nav[aria-label="Administration sections"] button'));
    (btns.find((b) => b.textContent?.includes('Audit Trail')) as HTMLButtonElement)?.click();
  });
  await new Promise((r) => setTimeout(r, 1200));

  const scrollables = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('*'));
    return all
      .filter((el) => el.scrollHeight > el.clientHeight + 10)
      .map((el) => ({
        tag: el.tagName,
        id: el.id,
        className: (el.className || '').toString().slice(0, 50),
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        overflowY: window.getComputedStyle(el).overflowY,
      }));
  });
  console.log('Scrollables:', JSON.stringify(scrollables, null, 2));

  await browser.close();
}

main().catch(console.error);
