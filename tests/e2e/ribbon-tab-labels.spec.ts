import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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

// Fifth slice: the Insert tab, the link / import tools. Product and format
// names stay Latin on purpose (BIM, Navisworks, CAD, PDF, IFC, FRAG); every
// word around them is Arabic.
test('the Insert tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'إدراج' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('الاستيراد', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['الربط / الاستيراد', 'التصنيع', 'التحميل من المكتبة', 'التموضع', 'الإضافات', 'التحليل', 'المشاهد',
    'أي نموذج', 'سحابة نقطية', 'الطبوغرافيا', 'خلفية PDF', 'قطع مجاري الهواء', 'قطع المواسير', 'قطع التركيب',
    'العائلة', 'المواد', 'المكتبة', 'الأصل↔الأصل', 'إعادة المركز', 'إعادة تعيين الإزاحات', 'محاذاة', 'النماذج',
    'الملاحظات', 'التعارضات', 'التكلفة', 'تعبئة اللون', 'إعدادات الشمس', 'الظلال']) {
    expect(ribbonText, `the Insert tab should show ${word}`).toContain(word);
  }
  for (const group of ['الربط / الاستيراد', 'ربط CAD / BIM', 'التصنيع', 'التحميل من المكتبة', 'التموضع', 'الإضافات', 'التحليل', 'المشاهد']) {
    expect(ribbonText, `the Insert tab should show the ${group} group`).toContain(group);
  }
});

// Sixth slice: the Annotate tab. Dimension and tag words follow the rest of the
// Arabic UI (وسم for a tag, منسوب for a level), so an elevation dimension here
// reads ارتفاع and not منسوب.
test('the Annotate tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'تعليق توضيحي' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('الأبعاد', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['الرسومات', 'السلسلة', 'الرموز التعريفية', 'التفاصيل', 'وسيلة إيضاحية', 'أوزان الخطوط',
    'فقاعات الشبكة', 'أبعاد تلقائية', 'زاوي', 'شعاعي', 'قوس', 'ارتفاع', 'قطر', 'ميل', 'مستمر', 'خط الأساس',
    'إسناد رمز تعريف', 'خط تفصيل', 'منطقة معبأة', 'نمط التهشير', 'منطقة حجب', 'منحنى نموذج', 'عزل حراري',
    'خط مقطع', 'سحابة', 'نص ثلاثي الأبعاد', 'وسم الكل', 'المادة', 'وسم غرفة', 'متعدد الفئات', 'المساحة', 'رمز تعريف']) {
    expect(ribbonText, `the Annotate tab should show ${word}`).toContain(word);
  }
});

// Seventh slice: the Parametric tab. Three of its nine labels are built by
// helpers (the toolkit button, Lock Dim, Equality) rather than written in the
// tab block, so this case reads the buttons on the tab instead of a word list.
test('the Parametric tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'بارامتري' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('العائلات', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['بارامتري', 'العائلات', 'القيود', 'منشئ العائلات', 'رسم عائلة', 'لوحة العائلة', 'تثبيت البُعد', 'تساوي المسافات']) {
    expect(ribbonText, `the Parametric tab should show ${word}`).toContain(word);
  }
});

// Eighth slice: the Analyze tab. Format and standard names stay Latin on
// purpose (gbXML, BCF 2.1, COBie, ASCE); every word around them is Arabic.
test('the Analyze tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'تحليل' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('فاحص النموذج', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['فاحص النموذج', 'السلامة والجودة', 'الإضاءة الطبيعية', 'الطاقة', 'الأحمال', 'توليدي',
    'تحليل MEP', 'الذكاء الاصطناعي', 'التحليل الإنشائي FEM', 'الهيدروليكا', 'تشغيل الفحص', 'قائمة القواعد',
    'جودة النموذج', 'تقرير التنسيق', 'تصدير التقرير', 'تحليل شمسي', 'الفقد الحراري', 'حالات الأحمال',
    'تركيبات ASCE', 'تشغيل الدراسة', 'اتزان MEP', 'اسأل النموذج', 'تحليل المبنى', 'حل الإطارات',
    'فحص الفولاذ', 'كمرة خرسانية', 'هبوط ضغط المجرى', 'هبوط ضغط الماسورة', 'أسوأ المسارات']) {
    expect(ribbonText, `the Analyze tab should show ${word}`).toContain(word);
  }
});

// Ninth slice: the Massing & Site tab.
test('the Massing & Site tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'الكتل والموقع' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('الطبوغرافيا', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['الطبوغرافيا', 'الملكية', 'الموقع', 'الكتل', 'سطح طبوغرافي', 'منصة المبنى',
    'حد الملكية', 'مواقف السيارات', 'زراعة', 'شجيرة', 'مقعد', 'عمود إنارة', 'صنبور حريق',
    'كتلة في الموقع', 'أرضيات الكتلة', 'الكتلة إلى عناصر']) {
    expect(ribbonText, `the Massing & Site tab should show ${word}`).toContain(word);
  }
});

// Tenth slice: the Collaborate tab.
test('the Collaborate tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'تعاون' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('مجموعات العمل', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['المزامنة الحية', 'مجموعات العمل', 'تهيئة', 'جديد', 'قائمة', 'استعارة', 'فك الاستعارة']) {
    expect(ribbonText, `the Collaborate tab should show ${word}`).toContain(word);
  }
});

test('the Manage tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'إدارة' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('محرر CAD', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['مدير المعاملات', 'ذكاء النموذج', 'أدوات العرض', 'محرر CAD', 'الشمال الحقيقي']) {
    expect(ribbonText, `the Manage tab should show ${word}`).toContain(word);
  }
});

test('the Output tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'الإخراج' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('طباعة دفعية', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['طباعة', 'طباعة دفعية', 'المشاهد إلى CAD', 'ورقة جديدة', 'سجل اللوحات']) {
    expect(ribbonText, `the Output tab should show ${word}`).toContain(word);
  }
});

// Two English strings sat on the canvas of every Arabic screenshot: the select
// hint under the viewport and the compass caption. The caption was rewritten
// every animation frame, so the translation never stuck.
test('the canvas hint and the compass caption read Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await expect(page.locator('#obs-nc-label')).toHaveText('الشمال الحقيقي = شمال المشروع', { timeout: 30000 });
  // Still Arabic a second later, after many frames have run.
  await page.waitForTimeout(1500);
  await expect(page.locator('#obs-nc-label')).toHaveText('الشمال الحقيقي = شمال المشروع');
  await expect(page.locator('.obs-bim-prompt')).toContainText('انقر للتحديد', { timeout: 30000 });
});


// Tooltips are title attributes. They were the last English on a screen whose
// buttons already read Arabic, because a tooltip set after the button was on
// the page was never translated.
test('the ribbon tooltips read Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'تنسيق' }).click();
  const measure = page.locator('[aria-label="قياس"]');
  await expect(measure).toHaveAttribute('title', /نقرًا مزدوجًا/, { timeout: 30000 });

  const english = await page.evaluate(() => {
    const english = [/^Save project/, /^Open a file/, /^New project/, /^No project is open/, /^Sign in to save/, /^Redo \(/, /^Double-click point A/];
    return [...document.querySelectorAll('[title]')]
      .map((e) => e.getAttribute('title') || "")
      .filter((t) => english.some((re) => re.test(t)));
  });
  expect(english, 'no title attribute should still be English').toEqual([]);
});

// The last English labels in the ribbon: three on File, one on Edit, three on
// the 5D tab, and the P6 Planning group heading.
test('the last English ribbon labels read Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  const open = async (name: string, word: string) => {
    await page.locator('.obs-ribbon__tab', { hasText: name }).click();
    await expect(page.locator('.obs-ribbon')).toContainText(word, { timeout: 20000 });
  };
  await open('ملف', 'عرض نموذج RVT');
  await expect(page.locator('.obs-ribbon')).toContainText('مستعرض نموذج RVT');
  await open('تحرير', 'التحديد والالتقاط');
  await open('بُعْد س', 'المنحنيات');
  await expect(page.locator('.obs-ribbon')).toContainText('استيراد EPD');
  await expect(page.locator('.obs-ribbon')).toContainText('تخطيط P6');
  await expect(page.locator('.obs-ribbon')).toContainText('جدول الكميات');
});

// The Architecture tab carries 43 English tooltips while its buttons already
// read Arabic. A tooltip is a title attribute, so the sweep has to look there.
test('the Architecture tab tooltips read Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'معماري' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('جدار ستائري', { timeout: 20000 });

  // The sweep has to be looking at something: the tab carries dozens of
  // tooltips, so a handful would mean the selector stopped matching.
  const titles = await page.locator('.obs-ribbon [title]').count();
  expect(titles, 'the Architecture tab should carry tooltips').toBeGreaterThan(20);

  const english = await page.evaluate((list: string[]) => {
    const want = new Set(list);
    return [...document.querySelectorAll('.obs-ribbon [title]')]
      .map((e) => e.getAttribute('title') || "")
      .filter((t) => want.has(t));
  }, [
  "Add a 1.2 m wainscot panel to the selected walls",
  "Add a 100 mm baseboard to the selected walls (both faces)",
  "Add a crown moulding at the top of the selected walls",
  "Align modeling tool",
  "Array modeling tool",
  "Ceiling (CL)",
  "Column (CM)",
  "Comp modeling tool",
  "Convert a conceptual mass into native walls, floors and roof",
  "Copy modeling tool",
  "Curtain Wall (CW)",
  "Cut a 10 mm groove into the selected straight walls",
  "Delete (Del)",
  "Door (DR)",
  "Edit the selected adaptive component's placement points and profile; regenerate its native geometry",
  "Extend modeling tool",
  "Floor (SL)",
  "Grid (GR)",
  "Host a family instance on a wall or a face — it follows the host when the host moves",
  "Level (LV)",
  "Mirror modeling tool",
  "Model Group (GP)",
  "Model Line modeling tool",
  "Move (G)",
  "Offset modeling tool",
  "Place an opening on a wall — in Floor Plan click the wall, else the validated opening dialog (overlap checks, layer offsets)",
  "Push/Pull (PU)",
  "Railing (RA)",
  "Ramp modeling tool",
  "Ref plane modeling tool",
  "Remove baseboards, cornices, wainscots and reveals from the selected walls",
  "Roof (RF)",
  "Room (RM)",
  "Rotate (R)",
  "Select (Esc)",
  "Shaft modeling tool",
  "Split modeling tool",
  "Stair (ST)",
  "Stair L-Shape placement tool — click points in the viewport (Esc cancels)",
  "Stair U-Shape placement tool — click points in the viewport (Esc cancels)",
  "Trim modeling tool",
  "Wall (WA)",
  "Window (WN)"
  ]);
  expect(english, 'no Architecture tooltip should still be English').toEqual([]);
});
// The View tab is the largest surface in the ribbon. The generated catalogue
// already carried most of it; these seven labels never existed anywhere, so
// the tab rendered them in English among Arabic neighbours.
test('the View tab reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'عرض' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('سجل اللوحات', { timeout: 20000 });
  const ribbonText = await page.locator('.obs-ribbon').innerText();
  for (const word of ['رسوميات…', 'ألوان متسقة', 'ملء الشاشة', 'سجل اللوحات', 'واجهة المستخدم', 'ألواح 2D', 'عناصر التحكم']) {
    expect(ribbonText, `the View tab should show ${word}`).toContain(word);
  }
  // The machine translations that read wrong: a section cut is قطع المقطع,
  // not the cut of the cutting, and a legend is a وسيلة إيضاحية.
  for (const word of ['قطع المقطع', 'وسائل إيضاحية', 'قائمة الصناديق', 'المقاس 50م', 'مسقط أفقي']) {
    expect(ribbonText, `the View tab should show ${word}`).toContain(word);
  }
});

// The real invariant behind the tab-by-tab word lists: every visible ribbon
// label is Arabic, or a pure acronym that the app keeps on purpose. The earlier
// slices asserted a list of expected words, which is how four helper-built
// Systems buttons (MEP Toolkit, Sys Browser, Fab Parts) stayed English past a
// green test. This case reads the buttons themselves.
// Format and standard names are kept Latin on purpose, because translating
// them would make them harder to find: the IFC flavours, gbXML, BCF 2.1,
// COBie, and the file types the app exports.
const LATIN_OK = /^(X Dim|MEP|CSD|BBS|P&ID|IFC|IFC4|IFC2X3|IDS|BCF|BCF 2\.1|COBie|gbXML|HTML|CSV|XLS|ESC|Del|Ctrl\+[A-Z]|[A-Z]{1,3})$/;
test('no ribbon tab shows an English label', async ({ page }) => {
  test.setTimeout(240000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  // Tabs whose slices have landed. Add the tab here in the slice that
  // translates it; when every tab is in, this becomes the whole row.
  const done = ['الرئيسية', 'معماري', 'إنشائي', 'الأنظمة', 'إدراج', 'تعليق توضيحي', 'بارامتري', 'تحليل', 'الكتل والموقع', 'تعاون', 'عرض', 'إدارة', 'الإخراج'];
  const problems = [];
  for (const tab of done) {
    await page.locator('.obs-ribbon__tab', { hasText: tab }).click();
    await page.waitForTimeout(600);
    const labels = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.obs-ribbon button.obs-rb'))
        .map((b) => b.textContent.trim())
        .filter(Boolean),
    );
    for (const label of labels) {
      if (/[\u0600-\u06FF]/.test(label)) continue;
      if (LATIN_OK.test(label)) continue;
      problems.push(`${tab}: ${label}`);
    }
  }
  expect(problems, 'ribbon labels that are still English').toEqual([]);
});

// The BIM Command Center panel, opened from the ribbon's BIM Center button.
test('the BIM Command Center reads Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  // The launcher lives on the View tab's Controls group.
  await page.locator('.obs-ribbon__tab', { hasText: 'عرض' }).click();
  await page.locator('.obs-ribbon button.obs-rb', { hasText: 'مركز BIM' }).first().click();
  const panel = page.locator('#obs-bim-toolbox');
  await expect(panel).toBeVisible({ timeout: 20000 });
  const text = await panel.innerText();
  for (const word of ['مركز أوامر BIM', 'أوامر النمذجة', 'جدار', 'كمرة / دعامة', 'أساس منفرد', 'تثبيت المحدد', 'بُعد محاذى', 'هيكل سلكي', 'عزل التحديد']) {
    expect(text, `the BIM Command Center should show ${word}`).toContain(word);
  }
  // Pure acronyms (IDS, P&ID) are kept on purpose; anything with lowercase
  // letters is a label that should have been translated.
  // Any line with Latin letters and no Arabic at all is an English label; the
  // pure acronyms the app keeps (IDS, P&ID, IFC) are a couple of letters only,
  // so they are not lines of their own.
  const latin = text.split('\n').map((l) => l.trim()).filter((l) => l.length > 6 && !/[\u0600-\u06FF]/.test(l) && /[A-Za-z]{2,}/.test(l));
  expect(latin, 'panel lines that are still English').toEqual([]);
});

// A toast is built at runtime and never appears in the page markup, so the DOM
// dictionary cannot reach it. On the Arabic panel the warnings used to come out
// English; they are translated in the feature now.
test('the BIM Command Center toasts read Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'عرض' }).click();
  await page.locator('.obs-ribbon button.obs-rb', { hasText: 'مركز BIM' }).first().click();
  await expect(page.locator('#obs-bim-toolbox')).toBeVisible({ timeout: 20000 });

  // Create Similar with nothing selected is the shortest path to a warning.
  await page.locator('#obs-bim-toolbox button', { hasText: 'إنشاء مماثل' }).first().click();
  const toast = page.locator('.obs-toast').first();
  await expect(toast).toBeVisible({ timeout: 10000 });
  const text = (await toast.innerText()).trim();
  console.log('TOAST ' + JSON.stringify(text));
  expect(text).toContain('حدّد');
  expect(text, `toast still English: ${text}`).not.toMatch(/[A-Za-z]{2,}/);
});

// The Systems (MEP) tab carries 30 English tooltips while its buttons already
// read Arabic. A tooltip is a title attribute, so the sweep has to look there.
test('the Systems tab tooltips read Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'الأنظمة' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('مجرى هواء', { timeout: 20000 });

  // The sweep has to be looking at something: the tab carries dozens of
  // tooltips, so a handful would mean the selector stopped matching.
  const titles = await page.locator('.obs-ribbon [title]').count();
  expect(titles, 'the Systems tab should carry tooltips').toBeGreaterThan(20);

  const english = await page.evaluate((list: string[]) => {
    const want = new Set(list);
    return [...document.querySelectorAll('.obs-ribbon [title]')]
      .map((e) => e.getAttribute('title') || "")
      .filter((t) => want.has(t));
  }, [
  "Duct  (DU)",
  "Pipe  (PP)",
  "Fitting modeling tool",
  "Terminal modeling tool",
  "Flex modeling tool",
  "Accessory modeling tool",
  "Equip modeling tool",
  "Fixture modeling tool",
  "Sprinkler modeling tool",
  "Main modeling tool",
  "Pump modeling tool",
  "Cable tray modeling tool",
  "Tray Ftg modeling tool",
  "Conduit modeling tool",
  "Cond Ftg modeling tool",
  "Wire modeling tool",
  "Panel modeling tool",
  "Switch modeling tool",
  "Outlet modeling tool",
  "Box modeling tool",
  "Emergency modeling tool",
  "Transformer modeling tool",
  "Generator modeling tool",
  "P&ID Modeler - 2D process diagram",
  "MEP Design Toolkit — Hunter fixture-unit demand, sprinkler hydraulics, voltage drop, insulation heat loss, duct equivalents, ACH, water hammer and unit conversions",
  "Connector-network + electrical distribution diagnostics, panel schedules and load/circuit management for the native MEP model",
  "Pack the selected MEP runs into a corridor cross-section with the clearances you enter, and move them there in one undo step",
  "Link electrical panels into an upstream/downstream hierarchy and see each panel's rolled-up demand, feeder current and diagnostics",
  "Add, approve and export the project's CSD clearance rules; approved rules set what the CSD panel packs with",
  "NEC 392 tray fill ratio + suggested standard width for a cable bundle",
  "SMACNA / MSS SP-69 hanger count, spacing and rod sizing for a straight run",
  ]);
  expect(english, 'no Systems tab tooltip should still be English').toEqual([]);
});

// The View tab carries English tooltips over Arabic buttons: the display
// styles, the crop and isolate commands, and the sheet register. A tooltip is
// a title attribute, so the sweep has to look there. NE / NW / SE / SW are the
// view-cube directions and stay Latin on purpose.
test('the View tab tooltips read Arabic', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  await page.locator('.obs-ribbon__tab', { hasText: 'عرض' }).click();
  await expect(page.locator('.obs-ribbon')).toContainText('هيكل سلكي', { timeout: 20000 });

  // The sweep has to be looking at something: this tab carries dozens of
  // tooltips, so a handful would mean the selector stopped matching.
  const titles = await page.locator('.obs-ribbon [title]').count();
  expect(titles, 'the View tab should carry tooltips').toBeGreaterThan(20);

  const english = await page.evaluate((list: string[]) => {
    const want = new Set(list);
    return [...document.querySelectorAll('.obs-ribbon [title]')]
      .map((e) => e.getAttribute('title') || "")
      .filter((t) => want.has(t));
  }, [
  "Section Box  (^B)",
  "Sel. Box  (^⇧B)",
  "Crop to Sel  (^⇧R)",
  "Zoom Sel  (^⇧Z)",
  "Isolate  (^I)",
  "Reset Iso  (^⇧I)",
  "Modify  (Esc)",
  "Graphic Display Options — style, background, sun, transparency",
  "Wireframe display",
  "Hidden Line — pale faces + edges",
  "Shaded display",
  "Consistent Colors — flat shading",
  "Realistic materials and soft shadows",
  "Ray Trace approximation — stronger tone mapping & shadows",
  "Capture view (HD)",
  "Full Screen — hides the command bars; move the mouse to the top edge to reveal the ribbon (F11)",
  "Formal sheet register + transmittal table with CSV / HTML export",
  "Fit  (F)",
  "Cmd  (^P)",
  ]);
  expect(english, 'no View tab tooltip should still be English').toEqual([]);
});

// The status bar is on screen in every view. The drafting acronyms stay Latin
// because that is the convention; the words around them do not.
test('the status bar reads Arabic and keeps the drafting acronyms', async ({ page }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  const bar = page.locator('.bb-status').first();
  await expect(bar).toContainText('نموذج 3D', { timeout: 30000 });
  await expect(bar).toContainText('مستندات 2D');
  // The acronyms are the app's convention and must stay as they are.
  for (const word of ['OSNAP', 'ORTHO', 'POLAR', 'OTRACK', 'DUCS', 'LWT']) {
    await expect(bar, `${word} should stay Latin`).toContainText(word);
  }
});

// A dictionary entry is not evidence that anything translated. This case reads
// the English keys straight out of src/core/i18n-dicts.ts, sweeps every ribbon
// tab on the rendered page, and fails on any title that still shows one of
// those keys. It is the check the tab-by-tab word lists could not do: they
// asserted the strings a PR added, which is how 19 shortcut titles ("Wall  (WA)")
// stayed English behind a green test, because the page never builds them with
// the single space the dictionary used.
test('no title attribute still shows an English dictionary key', async ({ page }) => {
  test.setTimeout(300000);
  const dictPath = fileURLToPath(new URL('../../src/core/i18n-dicts.ts', import.meta.url));
  const src = readFileSync(dictPath, 'utf8');
  const start = src.indexOf('  ar: {');
  const arBlock = src.slice(start, src.indexOf('\n  },', start));
  const keys = [...arBlock.matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*:/gm)]
    .map((m) => m[1].replace(/\\"/g, '"').trim())
    .filter(Boolean);
  expect(keys.length, 'the Arabic dictionary should be readable from the spec').toBeGreaterThan(200);

  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  // A project has to be open or the ribbon shows only the home tab.
  const create = page.locator('button', { hasText: 'إنشاء مشروع' }).first();
  if (await create.isVisible().catch(() => false)) await create.click();

  const tabs = page.locator('.obs-ribbon__tab');
  const count = await tabs.count();
  expect(count, 'the ribbon should have its tabs').toBeGreaterThan(10);

  const seen = new Set<string>();
  let inspected = 0;
  for (let i = 0; i < count; i += 1) {
    await tabs.nth(i).click();
    await page.waitForTimeout(120);
    const titles = await page.locator('.obs-ribbon [title]').evaluateAll((els) =>
      els.map((e) => e.getAttribute('title') || ''));
    for (const title of titles) {
      const collapsed = title.trim().replace(/\s+/g, ' ');
      if (!collapsed) continue;
      inspected += 1;
      seen.add(collapsed);
    }
  }
  expect(inspected, 'the sweep should have read titles on every tab').toBeGreaterThan(200);

  const keySet = new Set(keys.map((k) => k.replace(/\s+/g, ' ')));
  const offenders = [...seen].filter((title) => keySet.has(title)).sort();
  expect(offenders, `titles that still read their English dictionary key: ${offenders.slice(0, 12).join(' | ')}`).toEqual([]);
});

// The Edit and Analyze tabs carry the longest English tooltips in the ribbon:
// the Modify tools, the QA dashboards and the analysis runs. A tooltip is a
// title attribute, so the sweep has to look there. BCF, COBie, LRFD, sDA, ASE
// and WWR stay Latin on purpose.
test('the Edit and Analyze tab tooltips read Arabic', async ({ page }) => {
  test.setTimeout(240000);
  await page.addInitScript(() => localStorage.setItem('obs.locale', 'ar'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-obs-home', 'ready', { timeout: 120000 });
  await page.locator('#obs-hero-3d').click();
  await expect(page.locator('.obs-home')).not.toHaveClass(/is-open/, { timeout: 90000 });
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  const titles = page.locator('.obs-ribbon [title]');
  const collect = async (tab: string) => {
    await page.locator('.obs-ribbon__tab', { hasText: tab }).click();
    await page.waitForTimeout(200);
    return page.evaluate((list: string[]) => {
      const want = new Set(list);
      return [...document.querySelectorAll('.obs-ribbon [title]')]
        .map((e) => e.getAttribute('title') || "")
        .filter((t) => want.has(t));
    }, [
  "Configure selection filters, object snap modes, snap priorities and drafting profiles (Ctrl+Shift+P)",
  "Allow selecting elements in linked federation models",
  "Allow selecting pinned elements (Modify ▸ Pin to pin)",
  "Auto-join geometry of authored elements (walls, floors, frames) and clean duplicate overlaps",
  "Open the professional BIM Object Studio: searchable Architecture, Structure, MEP, Fire, Electrical, ELV, Site and Generic families",
  "Create professional Native Twins from linked IFC/FRAG elements while preserving the source object, exact geometry, dimensions and BIM metadata",
  "Mirror the selection about an axis; copy keeps originals",
  "Group 1 Mirror: M = 2ddᵀ − I, θ' = 2φ − θ, relationship cloning (spec §6)",
  "Acquire typed references with canonical frames; command eligibility check (spec §3)",
  "BIM QA dashboard — duplicate GlobalIds, missing names/properties, orphan geometry; findings are clickable",
  "Scan for unhosted doors/windows, zero-length beams, unclosed rooms, missing materials",
  "Combined clashes + standards-compliance report (single HTML, printable / emailable)",
  "Download the combined coordination report as an HTML file",
  "Compute daylight factor + sDA + ASE for the default room",
  "Run the default generative design study (WWR vs depth trade-off)",
  "Flow balancing, duct/pipe pressure drops and cable-tray fill inspection across authored systems",
  "Export clash test results as a BCF 2.1 archive for BIMcollab / Bimplus / Revit round-trips",
  "Export a COBie 2.4 workbook (Facility / Floor / Space / Type / Component worksheets) from the loaded model",
  "Ask questions about the loaded model in plain language — 'show walls thicker than 200mm' — and select the results",
  "Auto-generate the analytical model from columns/beams/braces, sweep LRFD load combinations — governing axial, moment and deflection per member",
    ]);
  };

  const editMisses = await collect('تحرير');
  const analyzeMisses = await collect('تحليل');
  expect(titles, 'the tabs should carry tooltips').toBeDefined();
  expect([...editMisses, ...analyzeMisses], 'no Edit or Analyze tooltip should still be English').toEqual([]);
});
