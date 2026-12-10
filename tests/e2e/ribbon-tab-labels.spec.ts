import { test, expect } from '@playwright/test';

// The ribbon tab row used to read as a mix: File / Architecture / Structure were
// translated while Home / Systems / Parametric / Collaborate / Output stayed
// English, because those five were never added to the dictionaries. Pseudo mode
// makes that visible: every tab that reaches the pipeline is accented and
// bracketed. "X Dim" is a product name and stays plain on purpose.
test('ribbon tab row translates as one piece in pseudo mode', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/?locale=xx-PS');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await page.waitForTimeout(3000);
  const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('.obs-ribbon__tab')).map((t) => t.textContent.trim()));
  console.log('TABS ' + JSON.stringify(tabs));
  const plain = tabs.filter((t) => !t.includes('⟦') && t !== 'X Dim');
  console.log('PLAIN ' + JSON.stringify(plain));
  expect(plain).toEqual([]);
});

// The Home tab is the default tab, and Arabic is the language this user reads,
// so its group labels and tool buttons are the first ribbon strings that have
// to land. Same spec also covers the switch from a translated locale to the
// pseudo mode: the mode stretches the recorded English original, so the row
// must not stay Arabic.
test('the Home tab reads Arabic, and pseudo mode still stretches it after the switch', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  // The 3D workspace opens on its own tab; the first tab is Home, the one that
  // holds the Draw and Modify tools this slice translates.
  await page.locator('.obs-ribbon__tab').first().click();
  await expect(page.locator('.obs-ribbon')).toContainText('جدار', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['باب', 'نافذة', 'عمود', 'تحديد', 'نقل']) {
    expect(ribbonText, `the Home tab should show ${word}`).toContain(word);
  }

  // ar -> xx-PS in a live session: the mode must stretch the English source,
  // not leave the Arabic text alone.
  const globe = page.locator('#app .obs-lang');
  await globe.locator('.obs-lang__btn').click();
  await globe.locator('.obs-lang__item[data-lang="xx-PS"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'xx-PS', { timeout: 20000 });
  await expect(page.locator('.obs-ribbon__tab').first()).toContainText('⟦', { timeout: 20000 });
  const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('.obs-ribbon__tab')).map((t) => t.textContent.trim()));
  expect(tabs.filter((t) => !t.includes('⟦')), 'every tab must be stretched after switching from Arabic').toEqual([]);
});

// Second slice of the ribbon Arabic work: the Architecture tab. It is the tab
// that carries the authoring tools, so its groups and buttons have to read
// Arabic, not a mix of Arabic and English.
test('the Architecture tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'معماري' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('جدار ستائري', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['درابزين', 'منحدر', 'غرفة', 'فتحة مستضافة', 'مستوى مرجعي', 'النمذجة المباشرة', 'القيود', 'الكسوات', 'شق جداري', 'كتلة في الموقع']) {
    expect(ribbonText, `the Architecture tab should show ${word}`).toContain(word);
  }
  // The group labels are the map of the tab; an untranslated one leaves an
  // English word sitting in the Arabic ribbon.
  for (const group of ['إنشاء', 'الفتحات', 'المرجعيات', 'الحركة', 'الكتل']) {
    expect(ribbonText, `the Architecture tab should show the ${group} group`).toContain(group);
  }
});

// Third slice: the Structure tab, the framing, foundation, connection and
// reinforcement tools. A wrong word here (a "gate" for a door, a "storey" for a
// floor) reads as a machine translation, so the words are asserted, not just
// the presence of Arabic.
test('the Structure tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'إنشائي' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('كمرة', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['دعامة', 'جملون', 'منفرد', 'بلاطة', 'خازوق', 'عزم', 'قص', 'وصلة', 'لوح قاعدة', 'لوح تاج', 'توليد التسليح', 'تصدير BBS', 'مراجعة التعارضات']) {
    expect(ribbonText, `the Structure tab should show ${word}`).toContain(word);
  }
  for (const group of ['التأطير', 'الأساسات', 'الوصلات', 'منشئ الجملونات', 'التسليح']) {
    expect(ribbonText, `the Structure tab should show the ${group} group`).toContain(group);
  }
  // "تداخل" is a rebar lap, not a column splice plate connection.
  expect(ribbonText, 'Splice must read وصلة, not تداخل').not.toContain('تداخل');
});

// Fourth slice: the Systems tab, the MEP tools. Two words here are worth
// pinning: ماسورة for a pipe and بريزة for an outlet are what an Egyptian site
// says, not the textbook أنبوب and مأخذ.
test('the Systems tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'الأنظمة' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('ماسورة', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['مجرى هواء', 'صينية كابلات', 'مجرى كابلات', 'بريزة', 'لوحة', 'مولد', 'محول', 'مضخة', 'مرشة', 'تباعد الحمالات', 'حساب امتلاء الصينية', 'قواعد CSD', 'أنظمة MEP', 'تنسيق الخدمات']) {
    expect(ribbonText, `the Systems tab should show ${word}`).toContain(word);
  }
  for (const group of ['التكييف', 'السباكة', 'الإطفاء', 'الحسابات', 'العرض']) {
    expect(ribbonText, `the Systems tab should show the ${group} group`).toContain(group);
  }
});
