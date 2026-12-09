import { expect, type Page } from '@playwright/test';

/**
 * Enter a workspace from the landing screen under the queued-entry contract.
 *
 * The app promises two things: a click taken while it is still booting is
 * acknowledged at once, and the workspace opens when boot reports ready.
 *
 * Half one asserts the app's own queued marker (`data-entry-queued`, set
 * synchronously by the click handler) rather than the rendered note, so a dead
 * card fails immediately while a slow first paint in a given engine does not.
 * How long the visible note took is logged, not asserted, so CI reports each
 * engine's real ack-to-paint time.
 *
 * Half two waits on the app's own ready signal instead of a fixed number.
 */
export async function enterWorkspaceFromLanding(
  page: Page,
  cardSelector: string,
  opts: { domClick?: boolean } = {},
): Promise<void> {
  const card = page.locator(cardSelector);
  await expect(card).toBeVisible({ timeout: 90000 });
  const wasReady = await page.evaluate(() => document.documentElement.dataset.obsHome === 'ready');

  // Watch the ack from inside the page so the numbers are not harness round trips.
  // Everything is timed from the click event itself, not from this call.
  await page.evaluate(() => {
    const noteEl = () => document.querySelector('.obs-home [data-home-booting-note]') as HTMLElement | null;
    const st: any = {
      t0: performance.now(),
      click: null,
      queued: null,
      note: null,
      closed: null,
      noteBefore: (noteEl()?.textContent || '').trim(),
    };
    (window as any).__obsEntryAck = st;
    document.addEventListener('click', () => { if (st.click == null) st.click = performance.now(); }, { capture: true, once: true });
    const since = () => performance.now() - (st.click ?? st.t0);
    const tick = () => {
      const ov = document.querySelector('.obs-home') as HTMLElement | null;
      const note = noteEl();
      const text = (note?.textContent || '').trim();
      if (st.click != null) {
        if (st.queued == null && ov?.dataset?.entryQueued) st.queued = Math.round(since());
        // The visible acknowledgement: the note text changed from what it said
        // before the click and is actually rendered.
        if (st.note == null && text && text !== st.noteBefore && note!.getClientRects().length) st.note = Math.round(since());
        if (st.closed == null && (!ov || !ov.classList.contains('is-open'))) st.closed = Math.round(since());
      }
      if ((st.closed == null || st.note == null) && performance.now() - st.t0 < 60000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  if (opts.domClick) await card.evaluate((el: HTMLElement) => el.click());
  else await card.click();

  if (!wasReady) {
    // Half one: the click was taken during boot and the app says so. Either the
    // queued marker is up, or entry already ran and the landing screen is gone.
    await expect(async () => {
      const state = await page.evaluate(() => {
        const ov = document.querySelector('.obs-home') as HTMLElement | null;
        return {
          closed: !ov || !ov.classList.contains('is-open'),
          queued: ov?.dataset?.entryQueued ?? null,
        };
      });
      expect(state.closed || state.queued, 'a click during boot must be acknowledged').toBeTruthy();
    }).toPass({ timeout: 2000 });
  }

  // Half two: entry runs off the app's ready signal. Wait for that state; a
  // boot that reports failure fails here rather than being waited out.
  await page.waitForFunction(
    () => {
      const s = document.documentElement.dataset.obsHome;
      return s === 'ready' || s === 'failed';
    },
    undefined,
    { timeout: 120000 },
  );
  const state = await page.evaluate(() => document.documentElement.dataset.obsHome);
  expect(state, 'boot must reach ready rather than report failure').toBe('ready');
  await expect(page.locator('.obs-home.is-open')).toHaveCount(0, { timeout: 15000 });

  // Log-only, never asserted: the engine's real ack-to-paint numbers.
  const engine = page.context().browser()?.browserType().name() ?? 'unknown';
  const ack = await page.evaluate(() => (window as any).__obsEntryAck ?? null);
  if (ack) {
    const show = (v: number | null) => (v == null ? 'not seen' : `${v}ms`);
    // eslint-disable-next-line no-console
    console.log(
      `[entry] ${engine}: click->queued=${show(ack.queued)} click->note=${show(ack.note)} click->homeClosed=${show(ack.closed)} (note text before click: "${ack.noteBefore}")`,
    );
  }
}
