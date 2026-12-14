/**
 * Ice Pack Tracker (Emcool Tracker) - Google Apps Script backend
 * Author: Clarence Lee - change APP_ATTRIBUTION below to set the in-app credit.
 * Deploy as Web App: Execute as "Me", Access "Anyone" (or "Anyone within org").
 */

// Credit line shown in the app's footer and in the page's author meta tag.
// Set it to an empty string '' to hide the footer.
const APP_ATTRIBUTION = 'Made by Clarence Lee';

const FREEZE_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours
const PACKS_SHEET_NAME = 'IcePacks';
const LOG_SHEET_NAME = 'ActivityLog';

// Short-lived script cache for sheet reads. With several people/tabs open
// at once — each polling every 30s, each pack switch doing a background
// reconcile — most requests are reading, not writing, and they're mostly
// asking for the same data within the same few seconds. Serving that from
// CacheService instead of hitting Sheets on every single request is the
// main lever for latency here, especially for page loads: whoever opens
// the app benefits from anyone else's (or their own) cache-warming read
// in roughly the last 8 seconds, turning what would be a fresh Sheets read
// into a cache hit. 8s keeps data feeling live relative to the 30s
// auto-refresh cadence while meaningfully raising the odds of a warm cache
// on initial load.
const CACHE_TTL_SECONDS = 8;
const CACHE_KEY_PACKS = 'packs_rows_v1';
const CACHE_KEY_LOG = 'log_rows_v1';

// Self-contained app icon (snowflake-blue tile + ice-cube emoji), reused for
// the page favicon (hardcoded in Index.html's <head>) and the manifest
// below — a data URI needs no separate asset route, which Apps Script
// Web Apps don't have a clean way to serve anyway.
const APP_ICON_DATA_URI = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMDAgMTAwIj48cmVjdCB3aWR0aD0iMTAwIiBoZWlnaHQ9IjEwMCIgcng9IjIyIiBmaWxsPSIjMWU4OGU1Ii8+PHRleHQgeD0iNTAiIHk9IjU4IiBmb250LXNpemU9IjU4IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBkb21pbmFudC1iYXNlbGluZT0ibWlkZGxlIj7wn6eKPC90ZXh0Pjwvc3ZnPg==';

// ---------- Web app entry point ----------

function doGet(e) {
  // A second "route" out of the same entry point: ?manifest=1 serves the
  // Web App Manifest JSON instead of the page, so <link rel="manifest">
  // in Index.html's <head> has something to point at. This is what lets
  // Android Chrome offer a real "Install app" / standalone-launch prompt
  // from "Add to Home Screen", rather than just a plain bookmark shortcut.
  if (e && e.parameter && e.parameter.manifest) {
    return buildManifestResponse_();
  }

  const packId = (e && e.parameter && e.parameter.id) || '';
  const template = HtmlService.createTemplateFromFile('Index');
  template.packId = packId;

  // Pre-fetch data server-side and embed it directly in the page, instead of
  // making the browser wait for a page load AND THEN a separate
  // google.script.run round trip before anything useful renders. One sheet
  // read covers both the single pack and the full list (avoids doing the
  // read twice). Falls back to null (client re-fetches normally) if the
  // sheets aren't set up yet.
  let initialStatus = null;
  let initialList = null;
  try {
    const data = getPacksRows_();
    const all = [];
    let match = null;
    // Single pass: build the full list and pick out the requested pack (if
    // any) at the same time, rather than an Array.find() second pass over
    // data we've already just iterated — every bit of doGet's synchronous
    // work counts toward the delay before the browser can paint anything.
    for (let i = 1; i < data.length; i++) {
      if (!data[i][0]) continue;
      const status = buildStatus_(data[i]);
      all.push(status);
      if (packId && status.packId === packId) match = status;
    }
    initialList = all;
    if (packId) {
      initialStatus = match || { error: 'Pack "' + packId + '" not found in IcePacks sheet.' };
    }
  } catch (err) {
    // Sheets missing/misconfigured — client-side fetchStatus() will surface the real error.
  }
  template.initialStatus = JSON.stringify(initialStatus);
  template.initialList = JSON.stringify(initialList);
  template.hasInitialData = !!(packId && initialStatus);
  // Lets the "copy link" button build a shareable .../exec?id=PACK_01 URL
  // without hardcoding the deployment ID client-side.
  template.scriptUrl = ScriptApp.getService().getUrl();
  template.attribution = APP_ATTRIBUTION;

  return template.evaluate()
    .setTitle('Emcool Tracker')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function buildManifestResponse_() {
  const manifest = {
    name: 'Emcool Tracker',
    short_name: 'Emcool',
    start_url: ScriptApp.getService().getUrl(),
    display: 'standalone',
    background_color: '#f5f7fa',
    theme_color: '#1e88e5',
    icons: [
      { src: APP_ICON_DATA_URI, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
    ]
  };
  return ContentService.createTextOutput(JSON.stringify(manifest))
    .setMimeType(ContentService.MimeType.JSON);
}

// Allows Index.html to pull in shared CSS/JS partials if you split them out later.
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

// ---------- Sheet helpers ----------

function getPacksSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(PACKS_SHEET_NAME);
  if (!sheet) throw new Error('Missing "' + PACKS_SHEET_NAME + '" sheet. Run setupSheets() once from the Apps Script editor.');
  return sheet;
}

function getLogSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(LOG_SHEET_NAME);
  if (!sheet) throw new Error('Missing "' + LOG_SHEET_NAME + '" sheet. Run setupSheets() once from the Apps Script editor.');
  return sheet;
}

function findPackRow_(data, packId) {
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === packId) return i;
  }
  return -1;
}

// ---------- Cached reads ----------

/**
 * Reads a sheet's full values, going through the script cache first.
 * Uses double-checked locking on a cache miss: only one concurrent request
 * actually hits Sheets to refresh the cache — everyone else who missed at
 * the same moment waits briefly on the lock, then reads the now-warm cache
 * instead of each independently re-reading the sheet ("thundering herd").
 */
function getCachedRows_(cacheKey, getSheetFn) {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(cacheKey);
  if (cached) return JSON.parse(cached);

  const lock = LockService.getScriptLock();
  let gotLock = false;
  try {
    // A real Sheets read of this size normally finishes in well under a
    // second, so whoever's holding the lock releases it fast — this just
    // bounds the rare worst case (e.g. a cold start) so a page load never
    // sits waiting anywhere near as long as the old 4s ceiling.
    gotLock = lock.tryLock(1500);
  } catch (err) {
    // Couldn't get the lock in time — fall through and read directly
    // rather than fail the request.
  }
  try {
    const cachedAfterLock = cache.get(cacheKey);
    if (cachedAfterLock) return JSON.parse(cachedAfterLock); // someone else just refreshed it

    const rows = getSheetFn().getDataRange().getValues();
    cache.put(cacheKey, JSON.stringify(rows), CACHE_TTL_SECONDS);
    return rows;
  } finally {
    if (gotLock) lock.releaseLock();
  }
}

function getPacksRows_() {
  return getCachedRows_(CACHE_KEY_PACKS, getPacksSheet_);
}

function getLogRows_() {
  return getCachedRows_(CACHE_KEY_LOG, getLogSheet_);
}

// Re-warms the packs cache with data we just wrote, so the very next reader
// (this user or anyone else) doesn't immediately miss and re-read Sheets.
function refreshPacksCache_(freshRows) {
  CacheService.getScriptCache().put(CACHE_KEY_PACKS, JSON.stringify(freshRows), CACHE_TTL_SECONDS);
}

function invalidateLogCache_() {
  CacheService.getScriptCache().remove(CACHE_KEY_LOG);
}

// ---------- Public API (called via google.script.run) ----------

/**
 * Returns status for one pack, or a list of all packs when packId is falsy.
 */
function getPackStatus(packId) {
  const data = getPacksRows_();

  if (!packId) {
    const all = [];
    for (let i = 1; i < data.length; i++) {
      if (data[i][0]) all.push(buildStatus_(data[i]));
    }
    return { list: all };
  }

  const rowIndex = findPackRow_(data, packId);
  if (rowIndex === -1) {
    return { error: 'Pack "' + packId + '" not found in IcePacks sheet.' };
  }
  return buildStatus_(data[rowIndex]);
}

function buildStatus_(row) {
  const [packId, name, status, lastPlaced, lastRemoved, borrowedBy] = row;
  const now = Date.now();
  const placedTime = lastPlaced ? new Date(lastPlaced).getTime() : null;

  let elapsedMs = 0;
  let remainingMs = FREEZE_DURATION_MS;
  let isReady = false;

  if (status === 'FREEZING' && placedTime) {
    elapsedMs = now - placedTime;
    remainingMs = Math.max(0, FREEZE_DURATION_MS - elapsedMs);
    isReady = elapsedMs >= FREEZE_DURATION_MS;
  } else if (status === 'READY') {
    isReady = true;
    remainingMs = 0;
  }

  return {
    packId: packId,
    name: name,
    status: status,             // FREEZING | READY | IN_USE
    lastPlaced: lastPlaced ? new Date(lastPlaced).toISOString() : null,
    lastRemoved: lastRemoved ? new Date(lastRemoved).toISOString() : null,
    elapsedMs: elapsedMs,
    remainingMs: remainingMs,
    isReady: isReady,
    borrowedBy: borrowedBy || null   // who currently has an IN_USE pack, if logged
  };
}

/**
 * action: 'PLACE' (start freezing) | 'REMOVE' (take out / remove early)
 * userName is required for 'REMOVE' — the borrower's name, shown wherever
 * this pack's status is displayed while it's out. Ignored for 'PLACE'.
 */
function updatePackStatus(packId, action, userName) {
  // Locating the row and reading the current placed-time tolerates the
  // cache's few-second staleness fine (freeze cycles run 24h) — the actual
  // write below always goes straight to the live sheet, never the cache.
  const data = getPacksRows_();
  const rowIndex = findPackRow_(data, packId);
  const sheet = getPacksSheet_();
  const logSheet = getLogSheet_();

  if (rowIndex === -1) {
    return { error: 'Pack "' + packId + '" not found in IcePacks sheet.' };
  }

  const now = new Date();
  const sheetRow = rowIndex + 1; // account for header row

  if (action === 'PLACE') {
    sheet.getRange(sheetRow, 3).setValue('FREEZING');       // status
    sheet.getRange(sheetRow, 4).setValue(now);               // last_placed_timestamp
    sheet.getRange(sheetRow, 6).setValue('');                // clear borrowed_by — back in the freezer
    logSheet.appendRow([Utilities.getUuid(), packId, 'PLACED_IN_FREEZER', now, '', '']);

  } else if (action === 'REMOVE') {
    const name = (userName || '').trim();
    if (!name) {
      return { error: 'A name is required to take a pack out of the freezer.' };
    }
    const placedTime = data[rowIndex][3] ? new Date(data[rowIndex][3]).getTime() : now.getTime();
    const hrsFrozen = ((now.getTime() - placedTime) / (1000 * 60 * 60)).toFixed(1);
    sheet.getRange(sheetRow, 3).setValue('IN_USE');           // status
    sheet.getRange(sheetRow, 5).setValue(now);                // last_removed_timestamp
    sheet.getRange(sheetRow, 6).setValue(name);               // borrowed_by
    logSheet.appendRow([Utilities.getUuid(), packId, 'REMOVED_FROM_FREEZER', now, hrsFrozen, name]);

  } else {
    return { error: 'Unknown action: ' + action };
  }

  // Re-fetch fresh state for the UI, and re-warm the cache with it
  // immediately — so the next reader (this user or anyone else) sees the
  // change right away instead of missing the cache and re-hitting Sheets.
  const refreshed = sheet.getDataRange().getValues();
  refreshPacksCache_(refreshed);
  invalidateLogCache_(); // a new ActivityLog row was just appended
  return buildStatus_(refreshed[rowIndex]);
}

const UTILIZATION_MONTHS_BACK = 6;

/**
 * Aggregates ActivityLog into monthly usage totals (across all packs) for
 * the Usage Stats bar chart: number of completed freeze->use cycles per
 * month, and total hours frozen per month. Returns a fixed trailing window
 * of months (oldest first, including the current month), with zero-filled
 * buckets for months with no activity, so the chart always has a
 * consistent, bounded number of bars.
 */
function getMonthlyUtilization() {
  const now = new Date();
  const tz = Session.getScriptTimeZone();
  const buckets = [];
  const byKey = {};
  for (let i = UTILIZATION_MONTHS_BACK - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = d.getFullYear() + '-' + (d.getMonth() + 1);
    const bucket = { key: key, label: Utilities.formatDate(d, tz, 'MMM'), cycles: 0, totalHours: 0 };
    buckets.push(bucket);
    byKey[key] = bucket;
  }

  const logData = getLogRows_();
  for (let i = 1; i < logData.length; i++) {
    const actionType = logData[i][2];
    const timestamp = logData[i][3];
    const durationHrs = logData[i][4];
    if (actionType !== 'REMOVED_FROM_FREEZER' || !timestamp) continue;

    const d = new Date(timestamp);
    const key = d.getFullYear() + '-' + (d.getMonth() + 1);
    const bucket = byKey[key];
    if (!bucket) continue; // outside the trailing window
    bucket.cycles += 1;
    bucket.totalHours += parseFloat(durationHrs) || 0;
  }

  buckets.forEach(b => { b.totalHours = Math.round(b.totalHours * 10) / 10; });
  return { list: buckets };
}

/**
 * Aggregates ActivityLog into per-pack usage totals — number of completed
 * freeze->use cycles and total hours frozen per pack. This is the raw
 * per-pack data the client uses to compute the mean/stddev and flag
 * abnormally high- or low-usage packs; includes every pack from IcePacks
 * even ones with zero logged cycles, so an unused pack shows up as a
 * legitimate "low usage" data point rather than being silently omitted.
 */
function getPackUsageStats() {
  const packsData = getPacksRows_();

  const statsById = {};
  for (let i = 1; i < packsData.length; i++) {
    const packId = packsData[i][0];
    if (!packId) continue;
    statsById[packId] = { packId: packId, name: packsData[i][1] || packId, cycles: 0, totalHours: 0 };
  }

  const logData = getLogRows_();
  for (let i = 1; i < logData.length; i++) {
    const packId = logData[i][1];
    const actionType = logData[i][2];
    const durationHrs = logData[i][4];
    if (!packId || actionType !== 'REMOVED_FROM_FREEZER') continue;
    if (!statsById[packId]) statsById[packId] = { packId: packId, name: packId, cycles: 0, totalHours: 0 };
    statsById[packId].cycles += 1;
    statsById[packId].totalHours += parseFloat(durationHrs) || 0;
  }

  const list = Object.keys(statsById).map(id => {
    const s = statsById[id];
    return { packId: s.packId, name: s.name, cycles: s.cycles, totalHours: Math.round(s.totalHours * 10) / 10 };
  });
  list.sort((a, b) => b.cycles - a.cycles || b.totalHours - a.totalHours);
  return { list: list };
}

// ---------- One-time setup ----------

/**
 * Run this once from the Apps Script editor (select setupSheets, click Run)
 * to create the two sheets with headers and a couple of sample packs.
 */
function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let packs = ss.getSheetByName(PACKS_SHEET_NAME);
  if (!packs) packs = ss.insertSheet(PACKS_SHEET_NAME);
  packs.clear();
  packs.appendRow(['pack_id', 'name', 'status', 'last_placed_timestamp', 'last_removed_timestamp', 'borrowed_by']);
  packs.appendRow(['PACK_01', 'Large Gel Pack A', 'IN_USE', '', '', '']);
  packs.appendRow(['PACK_02', 'Slim Brick B', 'IN_USE', '', '', '']);
  packs.setFrozenRows(1);
  packs.autoResizeColumns(1, 6);

  let log = ss.getSheetByName(LOG_SHEET_NAME);
  if (!log) log = ss.insertSheet(LOG_SHEET_NAME);
  log.clear();
  log.appendRow(['log_id', 'pack_id', 'action_type', 'timestamp', 'duration_frozen_hrs', 'user_name']);
  log.setFrozenRows(1);
  log.autoResizeColumns(1, 6);

  CacheService.getScriptCache().remove(CACHE_KEY_PACKS);
  invalidateLogCache_();

  Logger.log('Setup complete: IcePacks and ActivityLog sheets are ready.');
}
