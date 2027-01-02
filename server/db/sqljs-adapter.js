import initSqlJs from 'sql.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_DIR = path.join(__dirname, '../../database');
const MAIN_DB_PATH = path.join(DB_DIR, 'qsl_manager.db');
const ADDRESS_DB_PATH = path.join(DB_DIR, 'address.db');

let SQL;
let mainDb;
let addressDb;

// 批量写入时抑制每语句落盘（saveMainDatabase 会导出整个数据库到文件，逐条落盘在大批量导入时非常慢）
let saveSuppressedCount = 0;

// 确保数据库目录存在
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

/**
 * 初始化 SQL.js
 */
export async function initDatabase() {
  if (!SQL) {
    SQL = await initSqlJs();
  }

  // 加载或创建主数据库
  if (fs.existsSync(MAIN_DB_PATH)) {
    const buffer = fs.readFileSync(MAIN_DB_PATH);
    mainDb = new SQL.Database(buffer);
  } else {
    mainDb = new SQL.Database();
    createMainSchema();
  }

  // 确保新增表/字段存在（用于已有数据库升级），并初始化序号水印
  ensureMainSchema();
  ensureSyncSchema(mainDb, 'main');
  saveMainDatabase();

  // 加载或创建地址数据库
  if (fs.existsSync(ADDRESS_DB_PATH)) {
    const buffer = fs.readFileSync(ADDRESS_DB_PATH);
    addressDb = new SQL.Database(buffer);
  } else {
    addressDb = new SQL.Database();
    createAddressSchema();
    saveAddressDatabase();
  }
  ensureSyncSchema(addressDb, 'address');
  saveMainDatabase();
  saveAddressDatabase();

  console.log('✓ 数据库初始化成功');
  return { mainDb, addressDb };
}

/**
 * 保存主数据库到文件
 */
export function saveMainDatabase() {
  if (mainDb) {
    const data = mainDb.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(MAIN_DB_PATH, buffer);
  }
}

/**
 * 保存地址数据库到文件
 */
export function saveAddressDatabase() {
  if (addressDb) {
    const data = addressDb.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(ADDRESS_DB_PATH, buffer);
  }
}

/**
 * 创建主数据库架构
 */
function createMainSchema() {
  mainDb.run(`
    CREATE TABLE IF NOT EXISTS logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sort_id INTEGER,
      my_callsign TEXT,
      station_callsign TEXT NOT NULL,
      qso_date TEXT NOT NULL,
      time_on TEXT NOT NULL,
      time_off TEXT,
      band TEXT,
      band_rx TEXT,
      freq REAL,
      freq_rx REAL,
      mode TEXT,
      submode TEXT,
      rst_sent TEXT,
      rst_rcvd TEXT,
      tx_pwr REAL,
      comment TEXT,
      notes TEXT,
      adif_blob TEXT,
      qsl_sent TEXT DEFAULT 'N',
      qsl_rcvd TEXT DEFAULT 'N',
      qsl_sent_date TEXT,
      qsl_rcvd_date TEXT,
      sat_name TEXT,
      sat_mode TEXT,
      prop_mode TEXT,
      my_gridsquare TEXT,
      gridsquare TEXT,
      repeater_callsign TEXT,
      repeater_location TEXT,
      uplink_freq REAL,
      downlink_freq REAL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  mainDb.run(`
    CREATE TABLE IF NOT EXISTS qsl_cards (
      qsl_id TEXT PRIMARY KEY,
      direction TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      processed_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  mainDb.run(`
    CREATE TABLE IF NOT EXISTS qsl_log_link (
      qsl_id TEXT NOT NULL,
      log_id INTEGER NOT NULL,
      PRIMARY KEY (qsl_id, log_id),
      FOREIGN KEY (qsl_id) REFERENCES qsl_cards(qsl_id) ON DELETE CASCADE,
      FOREIGN KEY (log_id) REFERENCES logs(id) ON DELETE CASCADE
    )
  `);

  mainDb.run(`
    CREATE TABLE IF NOT EXISTS callsigns (
      callsign TEXT PRIMARY KEY
    )
  `);

  mainDb.run(`
    CREATE TABLE IF NOT EXISTS qsl_serial_counter (
      year TEXT NOT NULL,
      direction TEXT NOT NULL,
      last_serial INTEGER NOT NULL,
      PRIMARY KEY (year, direction)
    )
  `);

  // 创建索引
  mainDb.run(`CREATE INDEX IF NOT EXISTS idx_logs_callsign ON logs(station_callsign)`);
  mainDb.run(`CREATE INDEX IF NOT EXISTS idx_logs_date ON logs(qso_date)`);
  mainDb.run(`CREATE INDEX IF NOT EXISTS idx_qsl_status ON qsl_cards(status)`);

  saveMainDatabase();
}

/**
 * 确保主数据库新增表/字段存在（用于已有数据库升级），并初始化序号水印
 */
function ensureMainSchema() {
  mainDb.run(`
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  mainDb.run(`
    CREATE TABLE IF NOT EXISTS qsl_serial_counter (
      year TEXT NOT NULL,
      direction TEXT NOT NULL,
      last_serial INTEGER NOT NULL,
      PRIMARY KEY (year, direction)
    )
  `);

  // 为已有数据初始化序号水印：以当前年份每个方向的最大序号作为起点，
  // 后续解绑/回收卡号后序号不复用（留出空位）
  const currentYear = new Date().getUTCFullYear().toString().slice(-2);
  for (const direction of ['RC', 'TC']) {
    const existing = mainDb.exec(
      `SELECT last_serial FROM qsl_serial_counter WHERE year = '${currentYear}' AND direction = '${direction}'`
    );
    const hasRow = existing.length > 0 && existing[0].values.length > 0;
    if (!hasRow) {
      const maxCard = mainDb.exec(
        `SELECT qsl_id FROM qsl_cards WHERE direction = '${direction}' AND qsl_id LIKE '${currentYear}%' ORDER BY qsl_id DESC LIMIT 1`
      );
      let maxSerial = 0;
      if (maxCard.length > 0 && maxCard[0].values.length > 0) {
        const qslId = maxCard[0].values[0][0];
        maxSerial = parseInt(String(qslId).substring(2, 8), 10) || 0;
      }
      mainDb.run(
        `INSERT OR REPLACE INTO qsl_serial_counter (year, direction, last_serial) VALUES ('${currentYear}', '${direction}', ${maxSerial})`
      );
    }
  }

  // Keep a full local wall-clock timestamp for historical or scanned inventory actions.
  try {
    const cardInfo = mainDb.exec('PRAGMA table_info(qsl_cards)');
    if (cardInfo[0]) {
      const columns = cardInfo[0].values.map(row => row[1]);
      if (!columns.includes('processed_at')) {
        mainDb.run('ALTER TABLE qsl_cards ADD COLUMN processed_at TEXT');
      }
    }
  } catch (error) {
    console.warn('检查/添加 qsl_cards.processed_at 字段时出错:', error.message);
  }

  // 检查并添加缺失的字段（用于已有数据库升级）
  try {
    const logsInfo = mainDb.exec('PRAGMA table_info(logs)');
    if (logsInfo[0]) {
      const columns = logsInfo[0].values.map(row => row[1]); // 字段名在索引1
      if (!columns.includes('adif_blob')) {
        console.log('📝 添加 logs.adif_blob 字段...');
        mainDb.run('ALTER TABLE logs ADD COLUMN adif_blob TEXT');
      }
    }
  } catch (error) {
    console.warn('检查/添加 logs 字段时出错:', error.message);
  }
}

/**
 * 创建地址数据库架构
 */
function createAddressSchema() {
  // 创建 addresses 表
  addressDb.run(`
    CREATE TABLE IF NOT EXISTS addresses (
      callsign TEXT PRIMARY KEY,
      name TEXT,
      phone TEXT,
      address TEXT,
      postal_code TEXT,
      country TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 创建 sender_default 表
  addressDb.run(`
    CREATE TABLE IF NOT EXISTS sender_default (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT,
      phone TEXT,
      address TEXT,
      postal_code TEXT,
      country TEXT,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 检查并添加缺失的字段（用于现有数据库升级）
  try {
    // 检查 addresses 表是否有 phone 字段
    const addressesInfo = addressDb.exec("PRAGMA table_info(addresses)");
    if (addressesInfo[0]) {
      const columns = addressesInfo[0].values.map(row => row[1]); // 字段名在索引1
      if (!columns.includes('phone')) {
        console.log('📝 添加 addresses.phone 字段...');
        addressDb.run('ALTER TABLE addresses ADD COLUMN phone TEXT');
      }
    }

    // 检查 sender_default 表是否有 phone 字段
    const senderInfo = addressDb.exec("PRAGMA table_info(sender_default)");
    if (senderInfo[0]) {
      const columns = senderInfo[0].values.map(row => row[1]);
      if (!columns.includes('phone')) {
        console.log('📝 添加 sender_default.phone 字段...');
        addressDb.run('ALTER TABLE sender_default ADD COLUMN phone TEXT');
      }
    }
  } catch (error) {
    console.warn('检查/添加字段时出错:', error.message);
  }
  
  saveAddressDatabase();
}


/**
 * Durable change journal used by the mobile delta-sync endpoint. Triggers
 * capture writes from the existing web UI as well as writes made by sync.
 */
function ensureSyncSchema(database, scope) {
  database.run(`
    CREATE TABLE IF NOT EXISTS sync_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      entity TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  if (scope === 'main') {
    database.run(`CREATE TABLE IF NOT EXISTS sync_processed (change_id TEXT PRIMARY KEY, processed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  }

  const triggerSpecs = scope === 'main' ? [
    ['logs', 'id'],
    ['qsl_cards', 'qsl_id'],
    ['callsigns', 'callsign'],
    ['notes', 'id'],
  ] : [
    ['addresses', 'callsign'],
    ['sender_default', 'id'],
  ];

  for (const [table, key] of triggerSpecs) {
    for (const operation of ['insert', 'update', 'delete']) {
      const triggerName = `sync_${scope}_${table}_${operation}`;
      const rowAlias = operation === 'delete' ? 'OLD' : 'NEW';
      const hasUpdatedAt = operation === 'update' && table !== 'callsigns';
      const timestampGuard = hasUpdatedAt ? 'WHEN NEW.updated_at IS NOT OLD.updated_at' : '';
      database.run(`DROP TRIGGER IF EXISTS ${triggerName}`);
      database.run(`
        CREATE TRIGGER ${triggerName}
        AFTER ${operation.toUpperCase()} ON ${table}
        ${timestampGuard}
        BEGIN
          INSERT INTO sync_events (entity, entity_id, operation, changed_at)
          VALUES ('${table}', CAST(${rowAlias}.${key} AS TEXT), '${operation}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
        END
      `);

      // Some existing web routes update business fields without touching
      // updated_at. Touch it in a second trigger. Its nested UPDATE is then
      // captured exactly once by the journal trigger above.
      if (operation === 'update' && table !== 'callsigns') {
        const touchTriggerName = `sync_${scope}_${table}_touch_updated_at`;
        database.run(`DROP TRIGGER IF EXISTS ${touchTriggerName}`);
        database.run(`
          CREATE TRIGGER ${touchTriggerName}
          AFTER UPDATE ON ${table}
          WHEN NEW.updated_at IS OLD.updated_at
          BEGIN
            UPDATE ${table}
            SET updated_at = CASE
              WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 second')
              ELSE strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            END
            WHERE ${key} = NEW.${key};
          END
        `);
      }
    }
  }

  // The link table has a composite key and is journaled separately.
  if (scope === 'main') {
    for (const operation of ['insert', 'update', 'delete']) {
      const triggerName = `sync_main_qsl_log_link_${operation}`;
      const rowAlias = operation === 'delete' ? 'OLD' : 'NEW';
      database.run(`DROP TRIGGER IF EXISTS ${triggerName}`);
      database.run(`
        CREATE TRIGGER ${triggerName}
        AFTER ${operation.toUpperCase()} ON qsl_log_link
        BEGIN
          INSERT INTO sync_events (entity, entity_id, operation, changed_at)
          VALUES ('qsl_log_link', CAST(${rowAlias}.qsl_id AS TEXT) || ':' || CAST(${rowAlias}.log_id AS TEXT), '${operation}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
        END
      `);
    }
  }
}

/**
 * 将 undefined 归一化为 null（sql.js 无法绑定 undefined 类型的值）
 */
function normalizeParams(params) {
  return params.map(p => (p === undefined ? null : p));
}

/**
 * 执行查询并返回所有结果
 */
export function all(sql, params = [], dbType = 'main') {
  const db = dbType === 'address' ? addressDb : mainDb;

  try {
    const stmt = db.prepare(sql);
    if (params.length > 0) {
      stmt.bind(normalizeParams(params));
    }
    
    const results = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject());
    }
    stmt.free();
    
    return results;
  } catch (error) {
    console.error('SQL Error:', error.message);
    console.error('SQL:', sql);
    console.error('Params:', params);
    throw error;
  }
}

/**
 * 执行单条查询
 */
export function get(sql, params = [], dbType = 'main') {
  const results = all(sql, params, dbType);
  return results.length > 0 ? results[0] : null;
}

/**
 * 执行写入操作
 */
export function run(sql, params = [], dbType = 'main') {
  const db = dbType === 'address' ? addressDb : mainDb;
  
  try {
    db.run(sql, normalizeParams(params));

    // 获取影响的行数和最后插入的 ID
    const changes = db.getRowsModified();
    let lastInsertRowid = 0;
    
    if (changes > 0 && sql.trim().toUpperCase().startsWith('INSERT')) {
      const result = db.exec("SELECT last_insert_rowid() as id");
      if (result.length > 0 && result[0].values.length > 0) {
        lastInsertRowid = result[0].values[0][0];
      }
    }
    
    // 保存到文件（批量写入期间抑制逐条落盘，由 batch() 统一落盘）
    if (saveSuppressedCount === 0) {
      if (dbType === 'address') {
        saveAddressDatabase();
      } else {
        saveMainDatabase();
      }
    }

    return {
      changes,
      lastInsertRowid
    };
  } catch (error) {
    console.error('SQL Error:', error.message);
    console.error('SQL:', sql);
    console.error('Params:', params);
    throw error;
  }
}

/**
 * 批量执行写入并在结束时只落盘一次
 * 用于大批量导入/更新，避免每一条 run() 都导出整个数据库到文件
 * @param {Function} callback - 同步回调，内部执行多次 prepare().run()
 * @param {string} dbType - 'main' 或 'address'
 * @returns {*} - 回调返回值
 */
export function batch(callback, dbType = 'main') {
  saveSuppressedCount++;
  try {
    const result = callback();
    if (dbType === 'address') {
      saveAddressDatabase();
    } else {
      saveMainDatabase();
    }
    return result;
  } finally {
    saveSuppressedCount--;
  }
}

/**
 * 执行事务
 */
export function transaction(callback, dbType = 'main') {
  const database = dbType === 'address' ? addressDb : mainDb;
  let transactionStarted = false;
  saveSuppressedCount++;

  try {
    database.run('BEGIN TRANSACTION');
    transactionStarted = true;
    const result = callback();
    database.run('COMMIT');
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try { database.run('ROLLBACK'); } catch (rollbackError) {
        console.error('Database transaction rollback failed:', rollbackError.message);
      }
    }
    throw error;
  } finally {
    saveSuppressedCount--;
    // Persist once after the outermost transaction/batch has completed.
    if (saveSuppressedCount === 0) {
      if (dbType === 'address') saveAddressDatabase();
      else saveMainDatabase();
    }
  }
}

/**
 * 创建 prepare 对象（兼容 better-sqlite3 API）
 */
export function prepare(sql, dbType = 'main') {
  return {
    all: (...params) => {
      // 如果传入多个参数，将它们组合成数组
      // 如果传入一个数组，直接使用
      const paramArray = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      return all(sql, paramArray, dbType);
    },
    get: (...params) => {
      const paramArray = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      return get(sql, paramArray, dbType);
    },
    run: (...params) => {
      const paramArray = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
      return run(sql, paramArray, dbType);
    },
  };
}


/**
 * Export/replace the two authoritative databases as SQLite byte arrays.
 * Imported candidates are validated before any live database handle is changed.
 */
export function exportDatabaseFiles() {
  saveMainDatabase();
  saveAddressDatabase();
  return {
    main: Buffer.from(mainDb.export()),
    address: Buffer.from(addressDb.export()),
  };
}

function assertDatabaseIntegrity(database, requiredTables, label) {
  const integrity = database.exec('PRAGMA integrity_check');
  const result = integrity?.[0]?.values?.[0]?.[0];
  if (String(result).toLowerCase() !== 'ok') {
    throw new Error(`${label} database integrity check failed: ${result ?? 'no result'}`);
  }
  const tables = new Set(database.exec("SELECT name FROM sqlite_master WHERE type='table'")
    .flatMap(row => row.values.map(value => String(value[0]))));
  const missing = requiredTables.filter(table => !tables.has(table));
  if (missing.length) throw new Error(`${label} database is missing required tables: ${missing.join(', ')}`);
}

export function importDatabaseFiles(mainBytes, addressBytes) {
  if (!SQL) throw new Error('Database engine is not initialized');
  const mainBuffer = Buffer.from(mainBytes || []);
  const addressBuffer = Buffer.from(addressBytes || []);
  if (!mainBuffer.length || !addressBuffer.length) throw new Error('Both main and address database files are required');

  let candidateMain;
  let candidateAddress;
  try {
    candidateMain = new SQL.Database(mainBuffer);
    candidateAddress = new SQL.Database(addressBuffer);
    assertDatabaseIntegrity(candidateMain, ['logs', 'qsl_cards', 'qsl_log_link', 'callsigns'], 'Main');
    assertDatabaseIntegrity(candidateAddress, ['addresses', 'sender_default'], 'Address');
  } catch (error) {
    candidateMain?.close();
    candidateAddress?.close();
    throw new Error(`Invalid database pack: ${error.message}`);
  }

  const suffix = `.pack-import-${process.pid}-${Date.now()}`;
  const mainTemp = `${MAIN_DB_PATH}${suffix}.tmp`;
  const addressTemp = `${ADDRESS_DB_PATH}${suffix}.tmp`;
  const mainBackup = `${MAIN_DB_PATH}${suffix}.bak`;
  const addressBackup = `${ADDRESS_DB_PATH}${suffix}.bak`;
  const previousMain = mainDb;
  const previousAddress = addressDb;
  let mainReplaced = false;
  let addressReplaced = false;

  try {
    fs.writeFileSync(mainTemp, mainBuffer);
    fs.writeFileSync(addressTemp, addressBuffer);
    if (fs.existsSync(MAIN_DB_PATH)) fs.renameSync(MAIN_DB_PATH, mainBackup);
    if (fs.existsSync(ADDRESS_DB_PATH)) fs.renameSync(ADDRESS_DB_PATH, addressBackup);
    fs.renameSync(mainTemp, MAIN_DB_PATH);
    mainReplaced = true;
    fs.renameSync(addressTemp, ADDRESS_DB_PATH);
    addressReplaced = true;

    mainDb = candidateMain;
    addressDb = candidateAddress;
    ensureMainSchema();
    ensureSyncSchema(mainDb, 'main');
    ensureSyncSchema(addressDb, 'address');
    saveMainDatabase();
    saveAddressDatabase();

    previousMain?.close();
    previousAddress?.close();
    for (const file of [mainBackup, addressBackup, mainTemp, addressTemp]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    return { mainBytes: mainBuffer.length, addressBytes: addressBuffer.length };
  } catch (error) {
    mainDb = previousMain;
    addressDb = previousAddress;
    candidateMain?.close();
    candidateAddress?.close();
    if (mainReplaced && fs.existsSync(MAIN_DB_PATH)) fs.unlinkSync(MAIN_DB_PATH);
    if (addressReplaced && fs.existsSync(ADDRESS_DB_PATH)) fs.unlinkSync(ADDRESS_DB_PATH);
    if (fs.existsSync(mainBackup)) fs.renameSync(mainBackup, MAIN_DB_PATH);
    if (fs.existsSync(addressBackup)) fs.renameSync(addressBackup, ADDRESS_DB_PATH);
    for (const file of [mainTemp, addressTemp]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    throw new Error(`Database restore failed; original databases were retained: ${error.message}`);
  }
}

/**
 * 获取数据库实例
 */
export function getDb(dbType = 'main') {
  return dbType === 'address' ? addressDb : mainDb;
}

// 导出兼容 better-sqlite3 的 API
export const db = {
  prepare: (sql) => prepare(sql, 'main'),
  exec: (sql) => {
    mainDb.run(sql);
    saveMainDatabase();
  },
  transaction: (callback) => transaction(callback, 'main'),
  batch: (callback) => batch(callback, 'main'),
};

export const addressDbInstance = {
  prepare: (sql) => prepare(sql, 'address'),
  exec: (sql) => {
    addressDb.run(sql);
    saveAddressDatabase();
  },
  transaction: (callback) => transaction(callback, 'address'),
  batch: (callback) => batch(callback, 'address'),
};

export default {
  initDatabase,
  saveMainDatabase,
  saveAddressDatabase,
  all,
  get,
  run,
  prepare,
  transaction,
  batch,
  getDb,
  db,
  addressDbInstance
};

