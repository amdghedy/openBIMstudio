/**
 * DOM translation layer — COMPATIBILITY SHIM over the key-based i18n
 * service (./i18n.ts), not a second i18n system (consolidation 2026-11-20,
 * issues #140/#141).
 *
 * Most shell UI strings predate the key service and are plain English
 * literals. This layer closes that gap: dictionaries keyed by the exact
 * English source string are swapped into the live DOM (text nodes +
 * placeholder/title/aria-label attributes), and a debounced
 * MutationObserver keeps re-rendered surfaces translated.
 *
 * Locale state stays in ONE place — the i18n service (`obs.locale`). This
 * module only maps service locale ⇄ dictionary code and applies the DOM.
 * Formatted output (counts, plurals) is NOT done here: runtime-built
 * "N <fragment>" strings resolve through the key service's ICU messages
 * (counts.* in src/locales/*.json), so plural rules are real CLDR rules
 * instead of the old hand-curated "{n} element(s)" templates.
 *
 * New code must use t()/scoped() from ./i18n — never add entries to the
 * dictionaries below. The dictionaries are a frozen legacy fallback for
 * hardcoded shell strings until those strings migrate to keys.
 */
import { i18n, t, type Locale } from "./i18n";
import { DICTS, ensureGenDicts, hasGenDict } from "./i18n-dicts";
import { PSEUDO_LOCALE, isPseudoLocale, pseudoText } from "./pseudo-locale";

export interface DomLangDef {
  code: string;
  /** Native language name — shown untranslated in the switcher menu. */
  native: string;
  dir: "ltr" | "rtl";
  /** Service locale this dictionary code maps to (identity unless noted). */
  serviceLocale?: Locale;
}

/** Most spoken languages, ordered by global usage. */
export const LANGS: DomLangDef[] = [
  { code: "en", native: "English", dir: "ltr", serviceLocale: "en" },
  { code: "ar", native: "العربية", dir: "rtl", serviceLocale: "ar" },
  { code: "zh", native: "中文", dir: "ltr", serviceLocale: "zh-CN" },
  { code: "es", native: "Español", dir: "ltr", serviceLocale: "es" },
  { code: "fr", native: "Français", dir: "ltr", serviceLocale: "fr" },
  { code: "de", native: "Deutsch", dir: "ltr", serviceLocale: "de" },
  { code: "pt", native: "Português", dir: "ltr", serviceLocale: "pt-BR" },
  { code: "ru", native: "Русский", dir: "ltr", serviceLocale: "ru" },
  { code: "ja", native: "日本語", dir: "ltr", serviceLocale: "ja" },
  { code: "hi", native: "हिन्दी", dir: "ltr", serviceLocale: "hi" },
  // QA-only: stretches and accents everything the pipeline reaches, so the
  // strings it never touches stay plain English and stand out. Not a
  // translation; offered last so it is never mistaken for a language.
  { code: PSEUDO_LOCALE, native: "Pseudo-locale (QA)", dir: "ltr", serviceLocale: PSEUDO_LOCALE },
];

const SKIP_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "CODE", "PRE", "TEXTAREA", "KBD",
]);
const TRANSLATABLE_ATTRS = ["placeholder", "title", "aria-label"] as const;

let current = "en";
let dict: Record<string, string> | null = null;
let observer: MutationObserver | null = null;

const originalText = new WeakMap<Text, string>();
const originalAttrs = new WeakMap<Element, Map<string, string>>();

export function getDomLang(): string {
  return current;
}

export function langDef(code: string): DomLangDef {
  return LANGS.find((l) => l.code === code) ?? LANGS[0];
}

function skipSubtree(el: Element | null): boolean {
  return !!el && (!!el.closest("[data-i18n-skip]") || SKIP_TAGS.has(el.tagName));
}

/** Runtime-built "N <fragment>" text ("3 element(s)") → ICU count message. */
const COUNT_KEYS: Record<string, string> = {
  "element(s)": "counts.elements",
  "selected": "counts.selected",
  "authored selected": "counts.authoredSelected",
  // The 2D canvas right-click menu header: "3 OBJECT(S) SELECTED".
  "OBJECT(S) SELECTED": "counts.objectsSelected",
};

function tryNumTemplate(text: string): string | null {
  const m = text.match(/^(\s*)([\d][\d,]*(?:\s*[+×]\s*[\d][\d,]*)*)(\s+)(.+?)(\s*)$/);
  if (!m) return null;
  const key = COUNT_KEYS[m[4]];
  if (!key) return null;
  // A chained count ("3 + 4") is one total for plural selection.
  const n = m[2].split(/[+×]/).reduce((a, p) => a + Number(p.replace(/,/g, "").trim()), 0);
  if (!Number.isFinite(n)) return null;
  // ICU via the key service: real CLDR plural rules per locale (Arabic six
  // forms, Russian/Polish paucal, French 0-is-singular) and a
  // locale-formatted number. Falls back to the English ICU string when the
  // active locale has no counts.* entry (untranslated locales render English).
  return m[1] + t(key, { n }) + m[5];
}

function translateTextNode(node: Text): void {
  const parent = node.parentElement;
  if (!parent || skipSubtree(parent)) return;
  const raw = node.nodeValue ?? "";
  const trimmed = raw.trim();
  if (!trimmed) return;

  // The recorded English original is the lookup base — the node may
  // currently display a DIFFERENT language (e.g. switching ar → zh).
  const orig = originalText.get(node);
  if (isPseudoLocale(current)) {
    // Transform what the node shows RIGHT NOW: the app rewrites counters and
    // status text constantly, and re-applying a remembered original over fresh
    // text made the two fight forever. When the node currently shows another
    // language (switching ar -> xx-PS in a live session) its text is not an
    // English key, so the recorded English original is the base instead —
    // otherwise the whole page would stay Arabic in pseudo mode.
    const cur = raw.trim();
    if (!cur || cur.includes("⟦")) return;
    let base = cur;
    if (!knownLocalizableStrings().has(base)) {
      const english = orig?.trim();
      if (!english || !knownLocalizableStrings().has(english)) return;
      base = english;
    }
    const lead = raw.slice(0, raw.length - raw.trimStart().length);
    const trail = raw.slice(raw.trimEnd().length);
    node.nodeValue = lead + pseudoText(base) + trail;
    return;
  }
  if (current === "en" || !dict) {
    if (orig !== undefined) node.nodeValue = orig;
    return;
  }
  const baseRaw = orig ?? raw;
  const baseTrimmed = baseRaw.trim();
  if (!baseTrimmed) return;
  const tr = dict[baseTrimmed] ?? dict[baseTrimmed.replace(/\s+/g, " ")] ?? tryNumTemplate(baseTrimmed);
  if (!tr || tr === baseTrimmed) return;
  const lead = baseRaw.slice(0, baseRaw.length - baseRaw.trimStart().length);
  const trail = baseRaw.slice(baseRaw.trimEnd().length);
  if (orig === undefined) originalText.set(node, raw);
  const next = lead + tr + trail;
  if (node.nodeValue !== next) node.nodeValue = next;
}

function translateElementAttrs(el: Element): void {
  if (skipSubtree(el)) return;
  for (const attr of TRANSLATABLE_ATTRS) {
    const val = el.getAttribute(attr);
    if (!val) continue;
    const rec = originalAttrs.get(el);
    if (isPseudoLocale(current)) {
      const cur = val.trim();
      if (!cur || cur.includes("⟦")) continue;
      // Same rule as text nodes: an attribute that currently holds another
      // language is stretched from its recorded English original.
      const english = rec?.get(attr)?.trim();
      const base = knownLocalizableStrings().has(cur)
        ? cur
        : english && knownLocalizableStrings().has(english) ? english : null;
      if (!base) continue;
      el.setAttribute(attr, pseudoText(base));
      continue;
    }
    if (current === "en" || !dict) {
      const orig = rec?.get(attr);
      if (orig !== undefined) el.setAttribute(attr, orig);
      continue;
    }
    // Lookup from the recorded English original — the attribute may hold
    // another language's translation right now.
    const base = rec?.get(attr) ?? val;
    const baseTrimmed = base.trim();
    if (!baseTrimmed) continue;
    // The ribbon builds shortcut tooltips as `${label}  (${kbd})` with two
    // spaces, so an exact lookup misses every "Wall  (WA)" and the title stays
    // English while its button reads Arabic. Collapse runs of whitespace before
    // giving up, so the dictionary keeps one canonical spelling.
    const tr = dict[baseTrimmed] ?? dict[baseTrimmed.replace(/\s+/g, " ")];
    if (!tr || tr === baseTrimmed) continue;
    let store = rec;
    if (!store) { store = new Map(); originalAttrs.set(el, store); }
    if (!store.has(attr)) store.set(attr, val);
    if (el.getAttribute(attr) !== tr) el.setAttribute(attr, tr);
  }
}

/** Translate (or restore) every known string under `root`. */
export function translateRoot(root: ParentNode): void {
  if (root instanceof Element && skipSubtree(root)) return;
  // Guard: never let our own writes re-enter the observer.
  const obs = observer;
  observer = null;
  try {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      translateTextNode(n as Text);
    }
    const els = root instanceof Element
      ? [root as Element, ...Array.from(root.querySelectorAll("*"))]
      : Array.from(root.querySelectorAll("*"));
    for (const el of els) translateElementAttrs(el);
  } catch { /* live DOM moved under us — next pass catches up */ }
  observer = obs;
}

/** Switch the DOM dictionary for `code` and re-translate the document. */
export function setDomLang(code: string): void {
  const def = langDef(code);
  current = def.code;
  dict = def.code === "en"
    ? null
    // The pseudo locale has no dictionary of its own: every string the shim
    // sees is transformed in place (see translateTextNode), so an empty map
    // keeps the "no dictionary yet" restore path from firing.
    : isPseudoLocale(def.code)
      ? {}
      : DICTS[def.code] ?? null;
  translateRoot(document.body);
  // The DOM language is applied: announce it. This is the one moment the
  // dictionary is in force and getDomLang() is correct, which is what a
  // surface that builds its own markup per language needs to know. It fires
  // at boot (setDomLang from setupDomTranslate) and on every later switch.
  try { window.dispatchEvent(new CustomEvent("obs-dom-lang-changed")); } catch { /* */ }
  // Machine catalog not merged yet? Fetch it, then re-apply this language.
  // The pseudo locale has no catalog at all: pseudoText() transforms every
  // resolved string, so there is nothing to fetch. Asking anyway re-entered
  // setDomLang from a resolved promise for a locale that never gains a
  // dictionary, which is an endless microtask loop — the page froze during
  // boot, before any timer or animation frame could run.
  if (def.code !== "en" && !isPseudoLocale(def.code) && !hasGenDict(def.code)) {
    void ensureGenDicts(def.code).then(() => {
      if (current === def.code) setDomLang(def.code);
    });
  }
}

/** Service locale → dictionary code ("zh-CN" → "zh", "pt-BR" → "pt"). */
export function domLangFromLocale(locale: string): string {
  const byLocale = LANGS.find((l) => (l.serviceLocale ?? l.code) === locale);
  if (byLocale) return byLocale.code;
  const base = locale.split("-")[0];
  return LANGS.some((l) => l.code === base) ? base : "en";
}

/**
 * Translate one string through the active DOM dictionary.
 *
 * For text the code builds itself: a sentence assembled from a count and a word
 * is never a dictionary key, so the pass over the DOM can never translate it.
 * Callers keep the numbers and format names in the string and pass only the
 * words through here.
 */
export function domT(text: string): string {
  if (current === "en" || !dict) return text;
  const hit = dict[text];
  return hit && hit !== text ? hit : text;
}

/**
 * Translate one string against a named language's dictionary, without reading
 * the module's shared current/dict state. Surfaces that compose text from a
 * word plus decoration need this: the shared state is swapped by a listener on
 * the same event that asks them to redraw, and listener order decides whether
 * they read the old language or the new one.
 */
export function domTIn(code: string, text: string): string {
  const d = DICTS[code];
  if (!d) return text;
  const hit = d[text];
  return hit && hit !== text ? hit : text;
}

/** The dictionary code matching the current service locale. */
export function currentDomLang(): string {
  return domLangFromLocale(i18n.getLocale());
}

/**
 * Every English source string the DOM layer can localize, taken from the
 * shipped dictionaries (their keys ARE those strings). Pseudo mode uses it
 * to transform exactly the localizable text and leave the rest alone, which
 * is what makes the gaps visible — and keeps the pass bounded to a few
 * hundred nodes instead of every text node on the page.
 */
let localizableStrings: Set<string> | null = null;
function knownLocalizableStrings(): Set<string> {
  if (!localizableStrings) {
    localizableStrings = new Set<string>();
    for (const d of Object.values(DICTS)) {
      if (d) for (const key of Object.keys(d)) localizableStrings.add(key);
    }
  }
  return localizableStrings;
}

/** Register the switcher languages that have no catalog yet (meta-only). */
export function registerSwitcherLocales(): void {
  const registrations: Array<[Locale, string, "ltr" | "rtl"]> = [
    ["es", "Spanish", "ltr"],
    ["fr", "French", "ltr"],
    ["pt-BR", "Portuguese (BR)", "ltr"],
    ["ru", "Russian", "ltr"],
    ["hi", "Hindi", "ltr"],
  ];
  const known = new Set(i18n.listLocales().map((l) => l.id));
  for (const [id, name, dir] of registrations) {
    if (known.has(id)) continue;
    i18n.register(id, { meta: { name, nativeName: langDef(domLangFromLocale(id)).native, dir } });
  }
}

/** Debounced, targeted re-translation of whatever the app re-renders. */
function startObserver(): void {
  if (observer) return;
  const pending = new Set<ParentNode>();
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const roots = Array.from(pending);
    pending.clear();
    // Stop watching while we write. A write queues a characterData record even
    // when the value does not change, so leaving the observer connected makes
    // every pass schedule the next one. In pseudo mode, which rewrites every
    // text node on the page, that fed itself hard enough to block the main
    // thread; with the watch paused, only the app's own changes wake us.
    const obs = observer;
    obs?.disconnect();
    try {
      for (const root of roots) {
        if (root instanceof Element && !root.isConnected) continue;
        translateRoot(root);
      }
    } finally {
      if (obs && observer === obs) {
        obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      }
    }
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(flush);
  };
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "childList") {
        for (const n of r.addedNodes) {
          if (n.nodeType === Node.ELEMENT_NODE) pending.add(n as Element);
          else if (n.nodeType === Node.TEXT_NODE && n.parentElement) pending.add(n.parentElement);
        }
        if (!r.addedNodes.length && r.target) pending.add(r.target as ParentNode);
      } else if (r.target) {
        const host = r.target.nodeType === Node.TEXT_NODE
          ? (r.target as Text).parentElement
          : r.target as Element;
        if (host) pending.add(host);
      }
    }
    schedule();
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

/**
 * Boot: register missing service locales, follow the service locale
 * (which persists in `obs.locale`), start the observer. Changing the
 * language anywhere — this button or the Options panel — re-translates
 * the whole site via the `obs-locale-changed` event.
 */
export function setupDomTranslate(): void {
  registerSwitcherLocales();
  startObserver();
  setDomLang(currentDomLang());
  window.addEventListener("obs-locale-changed", () => {
    setDomLang(currentDomLang());
    refreshLanguageButtons();
  });
}

function refreshLanguageButtons(): void {
  try { window.dispatchEvent(new CustomEvent("obs-dom-lang-changed")); } catch { /* */ }
}
