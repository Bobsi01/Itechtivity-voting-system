import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  Client,
  OrderBy,
  TablesDB,
  TablesDBIndexType,
} from 'node-appwrite';
import {
  getCoreDatabaseId,
  isNotFoundError,
} from '../src/lib/db/tablesdb';
import appwriteManifest from '../appwrite.config.json';
import { assertWriteTarget, loadScriptEnv } from './lib/live-project-guard';

interface ConfigColumn {
  key: string;
  type: 'string' | 'integer' | 'boolean' | 'datetime' | 'enum';
  size?: number;
  required?: boolean;
  default?: string | number | boolean | null;
  elements?: string[];
  array?: boolean;
}

interface ConfigIndex {
  key: string;
  type: 'unique' | 'key' | 'fulltext';
  columns: string[];
  orders?: Array<'ASC' | 'DESC'>;
}

interface ConfigTable {
  $id: string;
  databaseId: string;
  name: string;
  enabled?: boolean;
  rowSecurity?: boolean;
  permissions?: string[];
  columns: ConfigColumn[];
  indexes: ConfigIndex[];
}

interface AppwriteConfig {
  tablesDB?: Array<{ $id: string; name: string; enabled?: boolean }>;
  tables?: ConfigTable[];
}

const SCHEMA_POLL_INTERVAL_MS = 350;
const SCHEMA_POLL_MAX_ATTEMPTS = 60;

/** Loads the script settings and stops before any client exists if the target is live without --live. */
export function prepareWriteTarget(): void {

  const allowLive = process.argv.includes('--live');
  loadScriptEnv(allowLive);
  assertWriteTarget({
    projectId: process.env.APPWRITE_PROJECT_ID,
    liveProjectId: appwriteManifest.projectId,
    allowLive,
  });
}

function delay(ms: number): Promise<void> {

  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitForTableReady(
  tablesDB: TablesDB,
  databaseId: string,
  tableId: string
): Promise<void> {

  for (let attempt = 0; attempt < SCHEMA_POLL_MAX_ATTEMPTS; attempt += 1) {
    const table = await tablesDB.getTable({ databaseId, tableId });
    const columnsReady = table.columns.every((col) => {
      const status = (col as { status?: string }).status;
      return !status || status === 'available';
    });
    const indexesReady = table.indexes.every((idx) => {
      return !idx.status || idx.status === 'available';
    });

    if (columnsReady && indexesReady) {
      return;
    }

    await delay(SCHEMA_POLL_INTERVAL_MS);
  }

  throw new Error(`Timed out waiting for table ${tableId} schema to become available.`);
}

async function createColumn(
  tablesDB: TablesDB,
  databaseId: string,
  tableId: string,
  col: ConfigColumn
): Promise<void> {

  const required = col.required ?? false;
  const array = col.array ?? false;

  switch (col.type) {
    case 'string':
      await tablesDB.createStringColumn({
        databaseId,
        tableId,
        key: col.key,
        size: col.size ?? 255,
        required,
        xdefault: typeof col.default === 'string' ? col.default : null,
        array,
      });
      return;

    case 'integer':
      await tablesDB.createIntegerColumn({
        databaseId,
        tableId,
        key: col.key,
        required,
        xdefault: typeof col.default === 'number' ? col.default : null,
        array,
      });
      return;

    case 'boolean':
      await tablesDB.createBooleanColumn({
        databaseId,
        tableId,
        key: col.key,
        required,
        xdefault: typeof col.default === 'boolean' ? col.default : null,
        array,
      });
      return;

    case 'datetime':
      await tablesDB.createDatetimeColumn({
        databaseId,
        tableId,
        key: col.key,
        required,
        xdefault: typeof col.default === 'string' ? col.default : null,
        array,
      });
      return;

    case 'enum':
      await tablesDB.createEnumColumn({
        databaseId,
        tableId,
        key: col.key,
        elements: col.elements ?? [],
        required,
        xdefault: typeof col.default === 'string' ? col.default : null,
        array,
      });
      return;
  }
}

function mapIndexType(type: ConfigIndex['type']): TablesDBIndexType {

  switch (type) {
    case 'unique':
      return TablesDBIndexType.Unique;
    case 'fulltext':
      return TablesDBIndexType.Fulltext;
    case 'key':
    default:
      return TablesDBIndexType.Key;
  }
}

function mapOrders(orders?: Array<'ASC' | 'DESC'>): OrderBy[] | undefined {

  if (!orders || orders.length === 0) {
    return undefined;
  }

  return orders.map((order) => (order === 'DESC' ? OrderBy.Desc : OrderBy.Asc));
}

export async function ensureCoreTablesDbSchema(): Promise<void> {

  prepareWriteTarget();

  const endpoint = process.env.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1';
  const projectId = process.env.APPWRITE_PROJECT_ID || 'itechtivity-2027';
  const apiKey = process.env.APPWRITE_API_KEY || '';

  if (!apiKey || apiKey.includes('placeholder')) {
    throw new Error('Missing valid APPWRITE_API_KEY environment variable.');
  }

  const configPath = path.join(process.cwd(), 'appwrite.config.json');
  const rawConfig = fs.readFileSync(configPath, 'utf8');
  const config = JSON.parse(rawConfig) as AppwriteConfig;

  console.log(`[TablesDB Setup] Target project: ${projectId}`);

  const client = new Client()
    .setEndpoint(endpoint)
    .setProject(projectId)
    .setKey(apiKey);
  const tablesDB = new TablesDB(client);
  const coreDatabaseId = getCoreDatabaseId();

  // 1. Ensure itech2027-core database exists
  try {
    await tablesDB.get({ databaseId: coreDatabaseId });
    console.log(`[TablesDB Setup] Database '${coreDatabaseId}' exists.`);
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
    const dbMeta = config.tablesDB?.find((db) => db.$id === coreDatabaseId);
    await tablesDB.create({
      databaseId: coreDatabaseId,
      name: dbMeta?.name || 'Itechtivity 2027 Core',
      enabled: true,
    });
    console.log(`[TablesDB Setup] Created database '${coreDatabaseId}'.`);
  }

  const coreTables = (config.tables || []).filter(
    (table) => table.databaseId === 'itech2027-core'
  );

  // 2. Provision each core table, columns, and indexes idempotently
  for (const tableDef of coreTables) {
    let existingColKeys = new Set<string>();
    let existingIdxKeys = new Set<string>();

    try {
      const existing = await tablesDB.getTable({
        databaseId: coreDatabaseId,
        tableId: tableDef.$id,
      });
      existingColKeys = new Set(
        existing.columns.map((col) => (col as { key: string }).key)
      );
      existingIdxKeys = new Set(existing.indexes.map((idx) => idx.key));
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }

      await tablesDB.createTable({
        databaseId: coreDatabaseId,
        tableId: tableDef.$id,
        name: tableDef.name,
        permissions: [],
        rowSecurity: false,
        enabled: true,
      });
      console.log(`[TablesDB Setup] Created table '${tableDef.$id}'.`);
    }

    let createdColumns = false;
    for (const col of tableDef.columns) {
      if (!existingColKeys.has(col.key)) {
        await createColumn(tablesDB, coreDatabaseId, tableDef.$id, col);
        createdColumns = true;
      }
    }

    if (createdColumns) {
      await waitForTableReady(tablesDB, coreDatabaseId, tableDef.$id);
    }

    let createdIndexes = false;
    for (const idx of tableDef.indexes) {
      if (!existingIdxKeys.has(idx.key)) {
        await tablesDB.createIndex({
          databaseId: coreDatabaseId,
          tableId: tableDef.$id,
          key: idx.key,
          type: mapIndexType(idx.type),
          columns: idx.columns,
          orders: mapOrders(idx.orders),
        });
        createdIndexes = true;
      }
    }

    if (createdIndexes) {
      await waitForTableReady(tablesDB, coreDatabaseId, tableDef.$id);
    }

    console.log(
      `[TablesDB Setup] Verified table '${tableDef.$id}' (${tableDef.columns.length} cols, ${tableDef.indexes.length} indexes).`
    );
  }
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  ensureCoreTablesDbSchema()
    .then(() => {
      console.log('[TablesDB Setup] Core schema provisioning complete.');
    })
    .catch((error) => {
      console.error('[TablesDB Setup] Failed:', error);
      process.exit(1);
    });
}
