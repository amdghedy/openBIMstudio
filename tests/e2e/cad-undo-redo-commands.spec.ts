import { test, expect, type Page } from '@playwright/test';

// The Properties panel and the command line both have to be on screen for this
// spec: at the default 1280x720 the panel is scrolled out and reads as empty.
test.use({ viewport: { width: 1400, height: 900 } });

/**
 * Per-command undo/redo, one command at a time.
 *
 * The gap register's transaction-undo-redo row carried per-command evidence for
 * ERASE, COPY, MOVE and OFFSET only, and no automated per-command test at all:
 * every proof was a served run. This spec turns that into a regression test for
 * the commands whose effect the Properties panel can show digit for digit, so a
 * command that stops registering its act with the shared history fails here
 * instead of being found by hand.
 *
 * Each test draws its own geometry in a fresh drawing, so the history holds only
 * the draw plus the one act under test — the earlier hand runs showed that
 * chaining commands in one page can walk an undo past the step being measured.
 */

async function openDrawing(page: Page): Promise<{ cmd: ReturnType<Page['locator']>; hist: () => Promise<string>; props: () => Promise<string> }> {
  await page.goto('/');
  await page.locator('html[data-obs-home="ready"]').waitFor({ timeout: 45000 });
  // The landing hero opens the drawing workspace; the ribbon's "New Drawing"
  // makes a second tab in a workspace that may not be the one under test.
  await page.locator('#obs-hero-2d').click({ timeout: 30000 });
  const cmd = page.locator('[data-r=cmd]:visible').first();
  await cmd.waitFor({ timeout: 30000 });
  const hist = async () => page.locator('[data-r=cmdhist]').first().innerText();
  // The Properties panel is not exposed by a data-r hook; its rows are the only
  // place the entity's Start/End/Length/Angle appear, so the page text is the
  // readout (the command history prints counts and command reports, not geometry).
  const props = async () => page.locator('body').innerText();
  // The engine reports itself ready in the command history; typing before that
  // lands the first line in the void.
  await expect.poll(hist, { timeout: 45000 }).toMatch(/Drawing engine initialized/);
  await page.waitForTimeout(800);
  return { cmd, hist, props };
}

function typer(page: Page, cmd: ReturnType<Page['locator']>) {
  return async (line: string) => {
    // Set the whole line, then Enter. Typing character by character splits on
    // the space inside "QSELECT ALL": QSELECT runs on the space and opens the
    // Quick Select dialog, which then covers the panels this spec reads.
    await cmd.click();
    await cmd.fill(line);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
  };
}

test('ROTATE: one undo puts the line back, one redo rotates it again', async ({ page }) => {
  test.setTimeout(120000);
  const { cmd, hist, props } = await openDrawing(page);
  const type = typer(page, cmd);
  for (const line of ['LINE', '0,0', '100,0', '']) await type(line);
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/End\s+100\.000,\s*0\.000/);

  for (const line of ['ROTATE', '0,0', '30']) await type(line);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/ROTATE: 1 object\(s\) rotated 30\.00°/);
  await expect.poll(props, { timeout: 15000 }).toMatch(/End\s+86\.603,\s*50\.000/);

  await type('UNDO');
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/End\s+100\.000,\s*0\.000/);

  await type('REDO');
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/End\s+86\.603,\s*50\.000/);
});

test('SCALE: the factor is undone and redone', async ({ page }) => {
  test.setTimeout(120000);
  const { cmd, hist, props } = await openDrawing(page);
  const type = typer(page, cmd);
  for (const line of ['LINE', '0,0', '100,0', '']) await type(line);
  await type('QSELECT ALL');

  for (const line of ['SCALE', '0,0', '2']) await type(line);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/SCALE: 1 object\(s\) scaled ×2\.0000/);
  await expect.poll(props, { timeout: 15000 }).toMatch(/End\s+200\.000,\s*0\.000/);

  await type('UNDO');
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/End\s+100\.000,\s*0\.000/);

  await type('REDO');
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/End\s+200\.000,\s*0\.000/);
});

test('COPY: the copy joins the drawing, undo takes it away again', async ({ page }) => {
  test.setTimeout(120000);
  const { cmd, hist, props } = await openDrawing(page);
  const type = typer(page, cmd);
  for (const line of ['LINE', '0,0', '100,0', '']) await type(line);
  await type('QSELECT ALL');

  for (const line of ['COPY', '0,0', '0,50']) await type(line);
  await expect.poll(hist, { timeout: 15000 }).toMatch(/COPY: 1 object\(s\) copied by 50\.00 mm/);
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/Selected\s+2\s+objects/);

  await type('UNDO');
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/End\s+100\.000,\s*0\.000/);

  await type('REDO');
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/Selected\s+2\s+objects/);
});

test('TRIM: cutting a piece off is one undoable act', async ({ page }) => {
  test.setTimeout(120000);
  const { cmd, hist, props } = await openDrawing(page);
  const type = typer(page, cmd);
  // A: 0,0 -> 100,0 (the piece to cut). B: 50,-50 -> 50,50 (the cutting edge).
  for (const line of ['LINE', '0,0', '100,0', '']) await type(line);
  for (const line of ['LINE', '50,-50', '50,50', '']) await type(line);
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/Total length\s+200\.00\s*mm/);

  await type('TRIM');
  await type('50,-50');
  await page.mouse.click(400, 600, { button: 'right' });
  await page.waitForTimeout(400);
  await type('80,0');
  await expect.poll(hist, { timeout: 15000 }).toMatch(/TRIM: 1 piece\(s\) kept\./);
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/Total length\s+150\.00\s*mm/);

  await type('UNDO');
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/Total length\s+200\.00\s*mm/);

  await type('REDO');
  await type('QSELECT ALL');
  await expect.poll(props, { timeout: 15000 }).toMatch(/Total length\s+150\.00\s*mm/);
});
