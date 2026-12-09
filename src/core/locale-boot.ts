/**
 * Locale boot sequence.
 */
import { ctx } from "./context";
import { i18n, t, type Locale, type Catalog } from "./i18n";
import { units, type UnitSystem } from "./units";
import { register, type ServiceMap } from "./services";
import { registerOption } from "./options-registry";
import { region, detectRegionProfile } from "./region";
import { PSEUDO_LOCALE, isPseudoLocale, pseudoFromSearch } from "./pseudo-locale";

import en from "../locales/en.json";
import ar from "../locales/ar.json";
import de from "../locales/de.json";
import ja from "../locales/ja.json";
import zhCN from "../locales/zh-CN.json";
import fr from "../locales/fr.json";
import es from "../locales/es.json";
import ptBR from "../locales/pt-BR.json";
import it from "../locales/it.json";
import zhTW from "../locales/zh-TW.json";
import ko from "../locales/ko.json";
import ru from "../locales/ru.json";
import tr from "../locales/tr.json";
import pl from "../locales/pl.json";
import nl from "../locales/nl.json";
import hi from "../locales/hi.json";
import he from "../locales/he.json";
import fa from "../locales/fa.json";
import ur from "../locales/ur.json";

const FONT_STACKS: Record<string, string> = {
  default: `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`,
  ar:      `"Noto Naskh Arabic", "Segoe UI", "Geeza Pro", system-ui, sans-serif`,
  he:      `"Noto Sans Hebrew", "Segoe UI", system-ui, sans-serif`,
  // Persian and Urdu had no stack and fell back to system sans: Persian
  // reads in Naskh Arabic; Urdu needs Nastaliq (falling back to Naskh).
  fa:      `"Noto Naskh Arabic", "Tahoma", "Segoe UI", system-ui, sans-serif`,
  ur:      `"Noto Nastaliq Urdu", "Noto Naskh Arabic", "Segoe UI", system-ui, sans-serif`,
  ja:      `"Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", "Meiryo", system-ui, sans-serif`,
  "zh-CN": `"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif`,
  "zh-TW": `"PingFang TC", "Microsoft JhengHei", "Noto Sans TC", system-ui, sans-serif`,
  ko:      `"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif`,
  hi:      `"Noto Sans Devanagari", "Nirmala UI", system-ui, sans-serif`,
};

function fontStackFor(locale: string): string {
  if (FONT_STACKS[locale]) return FONT_STACKS[locale];
  const base = locale.split("-")[0];
  return FONT_STACKS[base] ?? FONT_STACKS.default;
}

function applyLocaleCss(): void {
  if (typeof document === "undefined") return;
  const locale = i18n.getLocale();
  const stack = fontStackFor(locale);
  document.documentElement.style.setProperty("--font-ui", stack);
  document.documentElement.style.setProperty(
    "--font-mono",
    `ui-monospace, SFMono-Regular, "Cascadia Mono", "Noto Sans Mono", monospace`,
  );
}

function registerLocaleOptions(): void {
  registerOption({
    id: "locale.language",
    group: "Language & Region",
    label: "Language",
    description:
      "Interface language. Technical names (IFC entities, property set keys) " +
      "stay in their original form.",
    type: "select",
    default: i18n.getLocale(),
    choices: [
      ...i18n.listLocales()
        // Only translated locales are offered. An untranslated locale in
        // this list advertised a language the UI does not speak — worst
        // case he/fa/ur, an RTL flip around an English UI. They return
        // here when a dictionary + catalogue land for them (the audit
        // gates the translated set; see scripts/i18n-audit.mjs).
        .filter((l) => l.translated)
        .map((l) => ({
          value: l.id,
          // Every translated locale other than English is still partial:
          // each generated catalogue carries untranslated entries
          // (measured per locale by scripts/i18n-audit.mjs). Say so in
          // the list instead of implying a complete translation.
          label: l.id === "en"
            ? `${l.meta.nativeName}  ·  ${l.meta.name}`
            : `${l.meta.nativeName}  ·  ${l.meta.name}  (partial translation)`,
        })),
      // QA switch, not a language: accented and stretched text marks every
      // string the i18n pipeline reaches; plain English is a gap.
      {
        value: PSEUDO_LOCALE,
        label: "Pseudo-locale  ·  xx-PS  (QA: stretches translated text, leaves gaps in English)",
      },
    ],
    apply: (v) => i18n.setLocale(v as Locale),
  });

  registerOption({
    id: "locale.unitSystem",
    group: "Language & Region",
    label: "Unit system",
    description:
      "Display units for all lengths, areas, volumes and masses. " +
      "Model data is always stored in SI internally.",
    type: "select",
    default: units.getSystem(),
    choices: [
      { value: "metric-mm",   label: "Metric  ·  millimetres (mm)" },
      { value: "metric-cm",   label: "Metric  ·  centimetres (cm)" },
      { value: "metric-m",    label: "Metric  ·  metres (m)" },
      { value: "imperial-in", label: "Imperial  ·  inches / feet" },
      { value: "imperial-ft", label: "Imperial  ·  feet" },
    ],
    apply: (v) => units.setSystem(v as UnitSystem),
  });

  registerOption({
    id: "locale.currency",
    group: "Language & Region",
    label: "Currency",
    description: "Used by the 5D cost panel and BOQ exports.",
    type: "select",
    default: "USD",
    choices: [
      { value: "USD", label: "USD  ·  US Dollar" },
      { value: "EUR", label: "EUR  ·  Euro" },
      { value: "GBP", label: "GBP  ·  Pound Sterling" },
      { value: "AED", label: "AED  ·  UAE Dirham" },
      { value: "SAR", label: "SAR  ·  Saudi Riyal" },
      { value: "EGP", label: "EGP  ·  Egyptian Pound" },
      { value: "CNY", label: "CNY  ·  Chinese Yuan" },
      { value: "JPY", label: "JPY  ·  Japanese Yen" },
      { value: "INR", label: "INR  ·  Indian Rupee" },
      { value: "AUD", label: "AUD  ·  Australian Dollar" },
      { value: "CAD", label: "CAD  ·  Canadian Dollar" },
    ],
    apply: (v) => {
      try { localStorage.setItem("obs.currency", String(v)); } catch { /* */ }
    },
  });

  registerOption({
    id: "locale.regionProfile",
    group: "Language & Region",
    label: "Region profile",
    description:
      "One-stop setting that preselects language, units, currency, paper " +
      "size, date format and default standards packs for a country. " +
      "Individual fields can still be overridden below.",
    type: "select",
    default: region.getProfileId(),
    choices: [
      ...region.listProfiles().map((pr) => ({
        value: pr.id,
        label: `${pr.nativeName}  ·  ${pr.name}`,
      })),
      { value: "__custom", label: "Custom (manual overrides)" },
    ],
    apply: (v) => {
      if (v === "__custom") return;
      if (region.setProfile(String(v))) {
        const r = region.getResolved();
        i18n.setLocale(r.locale);
        units.setSystem(r.unitSystem);
        try { localStorage.setItem("obs.currency", r.currency); } catch { /* */ }
      }
    },
  });

  region.onChange((r) => {
    try {
      window.dispatchEvent(new CustomEvent("obs-region-changed", { detail: r }));
    } catch { /* */ }
    void r;
  });
}

export interface LocaleBootResult {
  locale: string;
  dir: "ltr" | "rtl";
  unitSystem: UnitSystem;
}

let booted = false;

export function setupLocale(): LocaleBootResult {
  if (booted) {
    return {
      locale: i18n.getLocale(),
      dir: i18n.getDirection(),
      unitSystem: units.getSystem(),
    };
  }
  booted = true;

  i18n.register("en", en as Partial<Catalog>);
  i18n.register("ar", ar as Partial<Catalog>);
  i18n.register("de", de as Partial<Catalog>);
  i18n.register("ja", ja as Partial<Catalog>);
  i18n.register("zh-CN", zhCN as Partial<Catalog>);
  i18n.register("fr", fr as Partial<Catalog>);
  i18n.register("es", es as Partial<Catalog>);
  i18n.register("pt-BR", ptBR as Partial<Catalog>);
  i18n.register("it", it as Partial<Catalog>);
  i18n.register("zh-TW", zhTW as Partial<Catalog>);
  i18n.register("ko", ko as Partial<Catalog>);
  i18n.register("ru", ru as Partial<Catalog>);
  i18n.register("tr", tr as Partial<Catalog>);
  i18n.register("pl", pl as Partial<Catalog>);
  i18n.register("nl", nl as Partial<Catalog>);
  i18n.register("hi", hi as Partial<Catalog>);
  i18n.register("he", he as Partial<Catalog>);
  i18n.register("fa", fa as Partial<Catalog>);
  i18n.register("ur", ur as Partial<Catalog>);
  // QA pseudo locale: no strings of its own. Every resolved string is
  // transformed by i18n.finish() and the DOM layer, so the catalog is a
  // marker that keeps setLocale() from falling back to English.
  i18n.register(PSEUDO_LOCALE, {
    meta: { name: "Pseudo-locale", nativeName: "Pseudo-locale (QA)", dir: "ltr" },
  } as Partial<Catalog>);

  i18n.boot();
  units.boot();
  region.boot();

  // First run (no saved profile): auto-detect region from browser languages.
  try {
    if (!localStorage.getItem("obs.region.profile")) {
      const langs = navigator.languages?.length
        ? [...navigator.languages]
        : [navigator.language ?? "en"];
      const pid = detectRegionProfile(langs);
      if (pid !== "intl" && region.setProfile(pid)) {
        const r = region.getResolved();
        i18n.setLocale(r.locale);
        units.setSystem(r.unitSystem);
      }
    } else {
      const r = region.getResolved();
      if (r.customized) {
        if (r.locale) i18n.setLocale(r.locale);
        if (r.unitSystem) units.setSystem(r.unitSystem);
      }
    }
  } catch { /* SSR/tests */ }

  // ?locale=xx-PS wins over the saved profile and over region detection:
  // a QA link has to land in pseudo mode no matter what this browser picked
  // last time. It is a session locale like any other, so the globe button
  // can switch back out of it.
  try {
    if (typeof location !== "undefined" && pseudoFromSearch(location.search)) {
      i18n.setLocale(PSEUDO_LOCALE);
    }
  } catch { /* SSR/tests */ }

  applyLocaleCss();

  i18n.onChange(() => {
    applyLocaleCss();
    try {
      window.dispatchEvent(new CustomEvent("obs-locale-changed", {
        detail: { locale: i18n.getLocale(), dir: i18n.getDirection() },
      }));
    } catch { /* */ }
  });

  const i18nService: ServiceMap["i18n"] = {
    t,
    setLocale: (l) => i18n.setLocale(l as Locale),
    getLocale: () => i18n.getLocale(),
    getDirection: () => i18n.getDirection(),
    isRTL: () => i18n.isRTL(),
    listLocales: () => i18n.listLocales(),
    translationStatus: (l) => i18n.translationStatus(l as Locale),
    onChange: (cb) => i18n.onChange(cb as (l: Locale) => void),
    register: (locale, catalog) =>
      i18n.register(locale as Locale, catalog as Partial<Catalog>),
    listMissing: () => i18n.listMissing(),
  };
  register("i18n", i18nService);
  ctx.features.i18n = i18nService;

  const unitsService: ServiceMap["units"] = {
    formatLength: (m, o) => units.formatLength(m, o),
    formatArea: (m2, o) => units.formatArea(m2, o),
    formatVolume: (m3, o) => units.formatVolume(m3, o),
    formatMass: (kg, o) => units.formatMass(kg, o),
    formatAngle: (rad, o) => units.formatAngle(rad, o),
    formatTemperature: (k, o) => units.formatTemperature(k, o),
    parseLengthInput: (s) => units.parseLengthInput(s),
    getSystem: () => units.getSystem(),
    setSystem: (s) => units.setSystem(s as UnitSystem),
    getConfig: () => units.getConfig(),
    onChange: (cb) => units.onChange(cb),
  };
  register("units", unitsService);
  ctx.features.units = unitsService;

  registerLocaleOptions();

  console.log(
    `[locale] booted · locale=${i18n.getLocale()} · dir=${i18n.getDirection()} ` +
    `· units=${units.getSystem()}`,
  );

  return {
    locale: i18n.getLocale(),
    dir: i18n.getDirection(),
    unitSystem: units.getSystem(),
  };
}