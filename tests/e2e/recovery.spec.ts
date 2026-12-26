import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { enterWorkspaceFromLanding } from './entry';

/**
 * Automatic journal replay — issue #101.
 *
 * Proves the real application flow, not a helper: a project is created
 * and edited in the UI, the renderer is genuinely crashed (CDP
 * Page.crash — no beforeunload, no visibilitychange, no cleanup), and a
 * fresh boot must replay the operation journal into the primary store
 * and say honestly what it recovered.
 *
 * Five scenarios:
 *   1. crash mid-edit (journal ahead of the primary store) → banner +
 *      the saved edits are back;
 *   2. crash with a corrupt journal tail → recovery up to the last good
 *      entry, the tail quarantined, and the banner says so;
 *   3. clean boot → no replay, no banner;
 *   4. replay is idempotent — two crash-recovery cycles, same state;
 *   5. journal absent → recovery still works from the last saved
 *      primary record, with no replay claimed.
 *
 * The "journal ahead" state in (1)/(2) is produced by deleting the
 * primary `projects` record after a real save. That is exactly the state
 * a crash leaves when it lands between the journal append and the
 * primary write: `putProject()` appends the journal entry FIRST and
 * only then writes the primary record. The window itself is
 * microseconds wide and cannot be hit by timing a real crash, so the
 * test stands in for it deterministically; the crash, the boot, the
 * replay and the banner are all real. The seeded states are labelled
 * as such in each test.
 *
 * Run: npx playwright test tests/e2e/recovery.spec.ts --project=chromium
 * (Chromium only: Page.crash is a CDP feature.)
 */

const stamp = (t0: number, m: string) => console.log(`[recovery ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

/* ── IndexedDB access from the page (the app's own database) ─────────── */
async function idbGetAll(page: Page, store: string): Promise<any[]> {
  return page.evaluate(([storeName]) => new Promise<any[]>((resolve, reject) => {
    const req = indexedDB.open('open-bim-studio');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(storeName, 'readonly');
      const get = tx.objectStore(storeName).getAll();
      get.onsuccess = () => resolve(Array.from(get.result ?? []));
      get.onerror = () => reject(get.error);
    };
    req.onerror = () => reject(req.error);
  }), [store]);
}

async function idbDeleteProjectRecord(page: Page, projectId: string): Promise<void> {
  await page.evaluate((pid) => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('open-bim-studio');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('projects', 'readwrite');
      tx.objectStore('projects').delete(pid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  }), projectId);
}

async function idbClearJournal(page: Page, projectId: string): Promise<void> {
  await page.evaluate((pid) => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('open-bim-studio');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['projectOps', 'projectOperationSnapshots'], 'readwrite');
      for (const store of ['projectOps', 'projectOperationSnapshots'] as const) {
        const keys = tx.objectStore(store).index('projectId').getAllKeys(pid);
        keys.onsuccess = () => { for (const k of keys.result) tx.objectStore(store).delete(k); };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  }), projectId);
}

async function idbCorruptLastOp(page: Page, projectId: string): Promise<number> {
  return page.evaluate((pid) => new Promise<number>((resolve, reject) => {
    const req = indexedDB.open('open-bim-studio');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('projectOps', 'readwrite');
      const store = tx.objectStore('projectOps');
      const all = store.index('projectId').getAll(pid);
      let lastSeq = -1;
      all.onsuccess = () => {
        const ops = [...(all.result as any[])].sort((a, b) => a.seq - b.seq);
        const last = ops[ops.length - 1];
        lastSeq = last.seq;
        store.put({ ...last, payload: null }); // torn entry: replace-state with no document
      };
      all.onerror = () => reject(all.error);
      tx.oncomplete = () => resolve(lastSeq); // resolve only after the corrupt write commits
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  }), projectId);
}

/* ── app interaction ─────────────────────────────────────────────────── */
/* ── log-only trace: who writes/clears the crash marker, and when ─────────
 * Diagnostic for intermittent CI failures (marker present on a clean boot,
 * one extra recovered wall). It records every write/clear of the crash marker
 * with a short stack plus the document's dirty flag at that moment. It only
 * prints; no assertion depends on it. */
const MARKER_KEY = 'obs.session.unsaved';
async function installMarkerTrace(page: Page): Promise<void> {
  await page.addInitScript((key: string) => {
    const log: string[] = [];
    (window as any).__markerTrace = log;
    const t0 = performance.now();
    const note = (op: string, k: string) => {
      if (k !== key) return;
      const dirty = (window as any).__OBS_CTX__?.features?.projects?.isDirty?.();
      const stack = (new Error().stack || '').split('\n').slice(2, 7).map((l) => l.trim().replace(/\(?https?:\/\/[^/]+\//, '(')).join(' < ');
      log.push(`${Math.round(performance.now() - t0)}ms ${op} dirty=${dirty} ${stack}`);
    };
    const set = Storage.prototype.setItem;
    const rem = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (k: string, v: string) { note('set', k); return set.call(this, k, v); };
    Storage.prototype.removeItem = function (k: string) { note('remove', k); return rem.call(this, k); };
  }, MARKER_KEY);
}
/** Await a page call, but never forever: a crashed renderer leaves evaluate()
 *  pending, and a diagnostic must not be able to hang the run. */
const within = async <T>(p: Promise<T>, ms: number): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<undefined>((res) => { timer = setTimeout(() => res(undefined), ms); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};
async function printMarkerTrace(page: Page, label: string): Promise<void> {
  // A crashed renderer never answers evaluate(): the promise simply never
  // settles. Race it, so a diagnostic can never hold the afterEach hook open —
  // this hook once hung until the 300 s test timeout and printed nothing.
  const log = await within(page.evaluate(() => (window as any).__markerTrace as string[] | undefined).catch(() => undefined), 5000);
  if (log?.length) console.log(`[marker-trace ${label}]\n` + log.join('\n'));
  else console.log(`[marker-trace ${label}] nothing recorded (page unresponsive, closed, or the trace was never installed)`);
}
/* ── log-only trace: every append to the project journal ───────────────────
 * The intermittent failure is "recovered 2 walls where 1 was expected", which
 * means the journal held one more entry at corruption time than the test put
 * there. This records who appended it (with a short stack) and when, and the
 * test prints the whole op list either side of the corruption. Print only. */
async function installJournalTrace(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as any).__journalTrace = log;
    const t0 = performance.now();
    const add = IDBObjectStore.prototype.add;
    const put = IDBObjectStore.prototype.put;
    const note = (op: string, store: string, value: any) => {
      if (store !== 'projectOps') return;
      const seq = value && typeof value === 'object' ? value.seq : undefined;
      const els = value && value.payload && Array.isArray(value.payload.elements) ? value.payload.elements.length : -1;
      const stack = (new Error().stack || '').split('\n').slice(2, 7).map((l) => l.trim().replace(/\(?https?:\/\/[^/]+\//, '(')).join(' < ');
      log.push(`${Math.round(performance.now() - t0)}ms ${op} seq=${seq} elements=${els} ${stack}`);
    };
    IDBObjectStore.prototype.add = function (value: any, key?: any) { note('add', this.name, value); return add.call(this, value, key); };
    IDBObjectStore.prototype.put = function (value: any, key?: any) { note('put', this.name, value); return put.call(this, value, key); };
  });
}
async function printJournalTrace(page: Page, label: string): Promise<void> {
  const log = await within(page.evaluate(() => (window as any).__journalTrace as string[] | undefined).catch(() => undefined), 5000);
  if (log?.length) console.log(`[journal-trace ${label}]\n` + log.join('\n'));
  else console.log(`[journal-trace ${label}] nothing recorded (page unresponsive, closed, or the trace was never installed)`);
}
/** Every journal entry for a project, as the app stored it. Print only. */
async function dumpJournalOps(page: Page, projectId: string, label: string): Promise<void> {
  try {
    const rows = await within(page.evaluate((pid) => new Promise<any[]>((resolve, reject) => {
      const req = indexedDB.open('open-bim-studio');
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('projectOps', 'readonly');
        const all = tx.objectStore('projectOps').index('projectId').getAll(pid);
        all.onsuccess = () => {
          const ops = [...(all.result as any[])].sort((a, b) => a.seq - b.seq);
          resolve(ops.map((o) => ({
            seq: o.seq,
            at: o.at ?? o.ts ?? null,
            elements: o.payload && Array.isArray(o.payload.elements) ? o.payload.elements.length : -1,
            hasPayload: !!o.payload,
          })));
        };
        all.onerror = () => reject(all.error);
      };
      req.onerror = () => reject(req.error);
    }), projectId), 15000);
    if (!rows) { console.log(`[journal ${label}] dump timed out`); return; }
    console.log(`[journal ${label}] ${rows.length} op(s): ` + rows.map((r: any) =>
      `seq${r.seq} elements=${r.elements}${r.hasPayload ? '' : ' TORN'} at=${r.at ?? '-'}`).join(' | '));
  } catch (e: any) {
    console.log(`[journal ${label}] dump failed: ${e?.message || e}`);
  }
}
test.afterEach(async ({ page }, info) => {
  if (page.isClosed()) {
    console.log(`[marker-trace ${info.title}] page already closed; trace not readable`);
    return;
  }
  await printMarkerTrace(page, `${info.title} (${info.status})`);
  await printJournalTrace(page, `${info.title} (${info.status})`);
});

async function boot(page: Page): Promise<void> {
  await installMarkerTrace(page);
  await installJournalTrace(page);
  await page.goto('/');
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 60000 });
  await expect(page.locator('.obs-ribbon')).toBeVisible({ timeout: 60000 });
}

async function createProject(page: Page, name: string): Promise<string> {
  await enterWorkspaceFromLanding(page, '.obs-workspace-card[data-workspace="authoring"]');
  await page.keyboard.press('Control+n');
  const nameInput = page.locator('.obs-form-modal input[type="text"]').first();
  await expect(nameInput).toBeVisible({ timeout: 15000 });
  await nameInput.fill(name);
  await nameInput.press('Enter');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('obs.projects.lastId')), { timeout: 30000 }).not.toBeNull();
  return (await page.evaluate(() => localStorage.getItem('obs.projects.lastId'))) as string;
}

async function placeWall(page: Page, yFrac = 0.05): Promise<void> {
  const box = await page.evaluate(() => {
    const cs = [...document.querySelectorAll('canvas')].filter((c) => c.offsetWidth > 200 && c.offsetHeight > 200);
    cs.sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight);
    if (!cs[0]) return null;
    const r = cs[0].getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  expect(box, 'a large viewport canvas must be visible').toBeTruthy();
  const cx = box!.x + box!.width / 2;
  const cy = box!.y + box!.height / 2;
  const wallY = cy + box!.height * yFrac;
  await page.locator('button.obs-ribbon__tab[data-tab="architecture"]').click();
  await page.waitForTimeout(350);
  await page.getByRole('button', { name: 'Wall', exact: true }).first().click();
  await page.waitForTimeout(700);
  await expect.poll(() => page.evaluate(() => (window as any).__OBS_CTX__?.features?.authoring?.getActiveTool?.() ?? null), { timeout: 15000 }).toBe('wall');
  const authoredCount = () => page.evaluate(() => {
    const seen = new Set<string>();
    const ctx: any = (window as any).__OBS_CTX__;
    ctx?.world?.scene?.three?.traverse?.((o: any) => { if (o?.userData?.elementId) seen.add(String(o.userData.elementId)); });
    return seen.size;
  });
  const before = await authoredCount();
  await page.mouse.click(cx - box!.width * 0.2, wallY);
  await page.mouse.click(cx + box!.width * 0.2, wallY);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  await expect.poll(authoredCount, { timeout: 15000 }).toBeGreaterThan(before);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
}

/** Save through the app's own feature registry (the real saveProject). */
async function saveProject(page: Page): Promise<void> {
  const before = (await idbGetAll(page, 'projectOps')).length;
  await page.evaluate(async () => { await (window as any).__OBS_CTX__?.features?.projects?.saveProject?.(); });
  // 90 s, not 30: the save writes a whole project and this poll is the only
  // thing that notices when it has not landed. On a loaded CI runner it has
  // timed out three times on three different tests while the same specs passed
  // locally in 50-57 s. The assertion is unchanged - only how long it waits.
  await expect.poll(async () => (await idbGetAll(page, 'projectOps')).length, { timeout: 90000 }).toBeGreaterThan(before);
}

/** Mark the open document dirty through the app's own API (what any edit
 *  does) and wait for the eager crash marker. Used instead of placing a
 *  second wall for dirtiness: a wall placement takes seconds, and the
 *  25 s autosave tick can save it and clear the marker before the crash. */
async function makeDirty(page: Page): Promise<void> {
  await page.evaluate(() => { (window as any).__OBS_CTX__?.features?.projects?.markDirty?.(); });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('obs.session.unsaved')), { timeout: 15000 }).not.toBeNull();
}

/** Genuine renderer crash: no beforeunload, no cleanup handlers run. */
async function crashRenderer(page: Page): Promise<void> {
  const crashed = new Promise<void>((resolve) => page.once('crash', () => resolve()));
  const cdp = await page.context().newCDPSession(page);
  void cdp.send('Page.crash').catch(() => { /* target died mid-send: expected */ });
  await Promise.race([crashed, page.waitForTimeout(10000)]);
}

type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

/**
 * Capture the exact crash-window state BEFORE the crash: the journal,
 * the (deleted) primary record and the localStorage crash marker, all
 * written by the app's real save/dirty paths. The `indexedDB: true`
 * option (Playwright >= 1.51) is load-bearing — a plain storageState
 * capture does NOT carry IndexedDB, and a reboot from one sees an
 * empty journal and an empty project list: a test artefact, not a
 * recovery result. (Verified by probe: indexedDB:true round-trips the
 * app's databases into a fresh context.)
 */
async function captureCrashWindowState(page: Page): Promise<StorageState> {
  return page.context().storageState({ indexedDB: true });
}

/**
 * Reboot after a genuine crash from the captured crash-window state,
 * in a FRESH browser context. A new page in the SAME (crashed) context
 * would be the faithful "user relaunches the browser" flow, but
 * headless-shell shares the renderer across same-origin pages of a
 * context, so the post-crash newPage stalls on the dead shared
 * renderer — unpredictably (observed in CI: 3.5 min when it works,
 * past a 600 s test timeout when it doesn't). The fresh context gets
 * a clean renderer and boots in seconds; the state it recovers from
 * is the byte-exact pre-crash capture, so the replay, the quarantine
 * and the banner are all exercised for real. That a genuine crash
 * leaves the marker/journal behind in the first place is covered by
 * crash-recovery.spec.ts.
 */
async function rebootFromCapturedCrash(browser: Browser, state: StorageState): Promise<Page> {
  const ctx = await browser.newContext({ storageState: state });
  const page = await ctx.newPage();
  // The outcome key survives across reboots via the captured storage,
  // so a previous cycle's outcome would make the poll below return
  // immediately — before THIS boot's recovery step has run — and the
  // banner would still say "Checking…" (the idempotency scenario's
  // second cycle failed exactly this way). Clear the stale value on
  // navigation so the poll waits for the fresh outcome. The try/catch
  // covers about:blank, which has no storage.
  await page.addInitScript(() => { try { localStorage.removeItem('obs.recovery.last'); } catch { /* no storage on about:blank */ } });
  await boot(page);
  // The crash-recovery step runs near the END of boot (after every setup
  // step), long after the canvas is visible — wait for it to record its
  // outcome before reading any state.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('obs.recovery.last')), { timeout: 60000 }).not.toBeNull();
  return page;
}

/** Bounded teardown for a crashed context (closing it can hang the runner). */
async function closeCrashedContext(crashedPage: Page): Promise<void> {
  await Promise.race([
    crashedPage.context().close().catch(() => {}),
    new Promise((r) => setTimeout(r, 5000)),
  ]);
}

async function recoveryOutcome(page: Page): Promise<any> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('obs.recovery.last');
    return raw ? JSON.parse(raw) : null;
  });
}

async function primaryProject(page: Page): Promise<any> {
  const projects = await idbGetAll(page, 'projects');
  return projects[0] ?? null;
}

test('crash mid-edit: banner appears and the saved edits are back', async ({ page, browser }) => {
  test.setTimeout(300000);
  const t0 = Date.now();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  const projectId = await createProject(page, 'Recovery test');
  stamp(t0, 'project created');
  await placeWall(page);
  await saveProject(page);
  let doc = await primaryProject(page);
  expect(doc?.elements?.length, 'wall must be saved before the crash').toBe(1);
  stamp(t0, 'wall saved');

  // SEEDED crash-window state: the journal holds the save, the primary
  // record is gone — exactly what a crash between the journal append
  // and the primary write leaves behind.
  await idbDeleteProjectRecord(page, projectId);
  expect(await primaryProject(page), 'primary record must be gone before the crash').toBeNull();
  // A real crash in that window leaves the crash marker behind: the
  // marker is written when the document first goes dirty and cleared
  // only when the save completes. The clean save above cleared it, so
  // go dirty again before crashing.
  await makeDirty(page);
  // Capture the crash-window state BEFORE the crash (see the helper).
  const crashWindow = await captureCrashWindowState(page);
  await crashRenderer(page);
  stamp(t0, 'renderer crashed');

  const page2 = await rebootFromCapturedCrash(browser, crashWindow);
  stamp(t0, 'fresh boot, canvas visible');
  const banner = page2.locator('#obs-recovery-banner');
  await expect(banner).toBeVisible({ timeout: 60000 });
  await expect(banner).toContainText('Previous session ended without a clean save');
  await expect(banner).toContainText('Journal replay recovered');
  expect(await banner.getAttribute('data-recovery-status'), 'banner must report full recovery').toBe('full');
  stamp(t0, 'banner visible, full recovery reported');
  const outcome = await recoveryOutcome(page2);
  expect(outcome?.status).toBe('full');
  expect(outcome?.restoredFrom).toBe('journal');
  expect(outcome?.restored).toBe(true);
  expect(outcome?.appliedSeqs?.length).toBeGreaterThanOrEqual(1);
  doc = await primaryProject(page2);
  expect(doc?.elements?.length, 'the saved wall must be back in the primary store').toBe(1);
  expect(doc?.id).toBe(projectId);
  // The project was auto-reopened through the normal pipeline.
  await expect(page2.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 30000 });
  expect(errors, errors.join('\n')).toEqual([]);
  await closeCrashedContext(page);
  stamp(t0, 'teardown done');
});

test('crash with a corrupt journal tail: recovers up to the last good entry and says so', async ({ page, browser }) => {
  test.setTimeout(300000);
  const t0 = Date.now();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  const projectId = await createProject(page, 'Corrupt tail test');
  await placeWall(page);
  await saveProject(page); // op 1: 1 wall
  await placeWall(page, 0.25); // a different row — the same coordinates twice would overlap the first wall
  await saveProject(page); // op 2: 2 walls
  let doc = await primaryProject(page);
  expect(doc?.elements?.length, 'two walls must be saved before the crash').toBe(2);
  const ops = await idbGetAll(page, 'projectOps');
  expect(ops.length).toBeGreaterThanOrEqual(2);
  await dumpJournalOps(page, projectId, 'before corruption');
  stamp(t0, 'two walls saved');

  // SEEDED corruption: the last journal entry is torn (no document
  // payload), and the primary record is gone so recovery must come from
  // the journal alone.
  const corruptSeq = await idbCorruptLastOp(page, projectId);
  await dumpJournalOps(page, projectId, `after corruption of seq ${corruptSeq}`);
  // Print the traces while the renderer is still alive: after the crash
  // evaluate() never returns, which is exactly how this hook used to hang.
  await printMarkerTrace(page, 'corrupt tail test: before the crash');
  await printJournalTrace(page, 'corrupt tail test: before the crash');
  await idbDeleteProjectRecord(page, projectId);
  // Go dirty again so the crash leaves its marker (see test 1).
  await makeDirty(page);
  const crashWindow = await captureCrashWindowState(page);
  await crashRenderer(page);
  stamp(t0, 'renderer crashed');

  const page2 = await rebootFromCapturedCrash(browser, crashWindow);
  const banner = page2.locator('#obs-recovery-banner');
  await expect(banner).toBeVisible({ timeout: 60000 });
  // Text first: toContainText polls until the replay outcome has landed;
  // the data attributes below are only set by that same update.
  await expect(banner).toContainText('damaged');
  await expect(banner).toContainText('set aside');
  expect(await banner.getAttribute('data-recovery-status'), 'banner must NOT claim full recovery').toBe('partial');
  expect(await banner.getAttribute('data-quarantined-count')).toBe('1');
  stamp(t0, 'banner visible, partial recovery reported');
  const outcome = await recoveryOutcome(page2);
  expect(outcome?.status).toBe('partial');
  expect(outcome?.stoppedAtSeq).toBe(corruptSeq);
  expect(outcome?.stoppedReason).toMatch(/not a usable project document|no document payload/);
  expect(outcome?.quarantined?.map((q: any) => q.seq)).toEqual([corruptSeq]);
  expect(outcome?.restored).toBe(true);
  doc = await primaryProject(page2);
  expect(doc?.elements?.length, 'only the last good entry (1 wall) may be recovered').toBe(1);
  // The corrupt tail is quarantined as evidence — and gone from the live op store.
  const quarantine = (await idbGetAll(page2, 'projectJournalQuarantine')).filter((q: any) => q.projectId === projectId);
  expect(quarantine.length, 'one entry must be quarantined').toBe(1);
  expect(quarantine[0].seq).toBe(corruptSeq);
  const opsAfter = (await idbGetAll(page2, 'projectOps')).filter((o: any) => o.projectId === projectId);
  // The quarantined seq may be reused by recovery's own re-append (the
  // live max drops when the tail is removed), so what must hold is that
  // no TORN entry remains: every op at that seq now carries a valid doc.
  const atCorruptSeq = opsAfter.filter((o: any) => o.seq === corruptSeq);
  expect(atCorruptSeq.length, 'at most the recovery re-append may hold the freed seq').toBeLessThanOrEqual(1);
  for (const o of atCorruptSeq) {
    expect(o.payload && typeof o.payload === 'object' && Array.isArray(o.payload.elements), 'no torn entry may remain in the live op store').toBe(true);
  }
  expect(errors, errors.join('\n')).toEqual([]);
  await closeCrashedContext(page);
  stamp(t0, 'teardown done');
});

test('clean boot does not replay and shows no banner', async ({ page }) => {
  test.setTimeout(300000);
  const t0 = Date.now();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  const projectId = await createProject(page, 'Clean boot test');
  await placeWall(page);
  await saveProject(page);
  let doc = await primaryProject(page);
  expect(doc?.elements?.length).toBe(1);
  // SEEDED journal-ahead state, but NO crash: the save is journaled and
  // the primary record is gone. A clean boot must leave this exactly
  // alone — replay runs only after a crash marker.
  await idbDeleteProjectRecord(page, projectId);
  expect(await page.evaluate(() => localStorage.getItem('obs.session.unsaved')), 'no crash marker on a clean boot').toBeNull();
  await page.reload();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 60000 });
  await expect(page.locator('#obs-recovery-banner')).toHaveCount(0);
  expect(await recoveryOutcome(page), 'no recovery outcome may be recorded on a clean boot').toBeNull();
  expect(await primaryProject(page), 'the primary record must still be absent — clean boot does not replay').toBeNull();
  expect(errors, errors.join('\n')).toEqual([]);
  stamp(t0, 'clean boot left the journal alone');
});

test('replay is idempotent: two crash-recovery cycles, same state', async ({ page, browser }) => {
  // Two full crash + replay cycles on a loaded CI runner exceed 300 s.
  test.setTimeout(600000);
  const t0 = Date.now();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  const projectId = await createProject(page, 'Idempotency test');
  await placeWall(page);
  await saveProject(page);
  await idbDeleteProjectRecord(page, projectId);
  // Go dirty again so the crash leaves its marker (see test 1).
  await makeDirty(page);
  const crashWindow = await captureCrashWindowState(page);
  await crashRenderer(page);
  const page2 = await rebootFromCapturedCrash(browser, crashWindow);
  const banner1 = page2.locator('#obs-recovery-banner');
  await expect(banner1).toBeVisible({ timeout: 60000 });
  await expect(banner1).toContainText('Journal replay recovered');
  expect(await banner1.getAttribute('data-recovery-status')).toBe('full');
  const docAfterFirst = await primaryProject(page2);
  expect(docAfterFirst?.elements?.length).toBe(1);
  const outcome1 = await recoveryOutcome(page2);
  expect(outcome1?.status).toBe('full');
  stamp(t0, 'first recovery done');

  // Second crash, with no new save in between: the doc is clean, so make
  // it dirty (an in-memory-only wall — it is NOT journaled and must be
  // lost) to leave a fresh crash marker, then crash again.
  page2.on('pageerror', (e) => errors.push(e.message));
  await placeWall(page2);
  await expect.poll(() => page2.evaluate(() => localStorage.getItem('obs.session.unsaved')), { timeout: 15000 }).not.toBeNull();
  const crashWindow2 = await captureCrashWindowState(page2);
  await crashRenderer(page2);
  stamp(t0, 'second renderer crash');
  const page3 = await rebootFromCapturedCrash(browser, crashWindow2);
  const banner2 = page3.locator('#obs-recovery-banner');
  await expect(banner2).toBeVisible({ timeout: 60000 });
  // The second wall was never journaled, so replay has nothing newer than the saved
  // copy. Since #579 the banner says exactly that instead of claiming a recovery.
  await expect(banner2).toContainText('no unsaved change was recovered');
  expect(await banner2.getAttribute('data-recovery-status')).toBe('full');
  const docAfterSecond = await primaryProject(page3);
  expect(docAfterSecond?.elements?.length, 'the unsaved second wall must be lost; the recovered wall stays').toBe(1);
  expect(JSON.stringify(docAfterSecond), 'second replay must yield the identical document').toBe(JSON.stringify(docAfterFirst));
  const outcome2 = await recoveryOutcome(page3);
  expect(outcome2?.status).toBe('full');
  expect(errors, errors.join('\n')).toEqual([]);
  await closeCrashedContext(page2);
  await closeCrashedContext(page);
  stamp(t0, 'teardown done');
});

test('recovery from the last saved record when the journal is absent still works', async ({ page, browser }) => {
  test.setTimeout(300000);
  const t0 = Date.now();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  const projectId = await createProject(page, 'No journal test');
  await placeWall(page);
  await saveProject(page);
  let doc = await primaryProject(page);
  expect(doc?.elements?.length).toBe(1);
  // SEEDED journal-absent state: every journal entry for this project is
  // gone, but the last saved primary record remains.
  await idbClearJournal(page, projectId);
  expect((await idbGetAll(page, 'projectOps')).filter((o: any) => o.projectId === projectId)).toEqual([]);
  // Make it dirty (no new save) so the crash leaves a marker.
  await makeDirty(page);
  const crashWindow = await captureCrashWindowState(page);
  await crashRenderer(page);
  stamp(t0, 'renderer crashed');

  const page2 = await rebootFromCapturedCrash(browser, crashWindow);
  const banner = page2.locator('#obs-recovery-banner');
  await expect(banner).toBeVisible({ timeout: 60000 });
  await expect(banner).toContainText('No journal entries to replay');
  expect(await banner.getAttribute('data-recovery-status')).toBe('empty');
  const outcome = await recoveryOutcome(page2);
  expect(outcome?.status).toBe('empty');
  expect(outcome?.journalAbsent).toBe(true);
  expect(outcome?.restoredFrom).toBe('primary');
  expect(outcome?.restored).toBe(false);
  doc = await primaryProject(page2);
  expect(doc?.elements?.length, 'the last saved wall comes back from the primary record').toBe(1);
  expect(doc?.id).toBe(projectId);
  await expect(page2.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 30000 });
  expect(errors, errors.join('\n')).toEqual([]);
  await closeCrashedContext(page);
  stamp(t0, 'teardown done');
});
