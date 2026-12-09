# Pseudo-localization (`xx-PS`)

**What:** a QA-only locale that stretches and accents every string the i18n
pipeline reaches, so anything still rendering in plain English is a visible
gap instead of a grep result. ROADMAP Phase 0.

**Where:** `?locale=xx-PS` on any URL, or the language globe button (top-left)
→ *Pseudo-locale (QA)*, or Options → Language & Region → Language.

**What it does:** every string resolved through `t()` or rewritten by the DOM
translation layer comes back as `⟦áççéñţéð ţéẋţ·····⟧` — Latin letters
accented, ~35 % longer, wrapped in `⟦ ⟧`. Digits, punctuation and
`{placeholders}` are left alone so interpolation bugs stay visible.

**How to read the result:** accented and bracketed text is text the pipeline
can localize. Plain English next to it is text it never touches. Expect gaps
in canvas-drawn dimension text, sheet title blocks, anything inside
`<script>`, `<style>`, `<code>`, `<pre>`, `<textarea>` or `[data-i18n-skip]`,
and any surface that writes to the DOM directly instead of using `t()`.

**Not a language:** it carries no strings of its own (`src/core/pseudo-locale.ts`
+ an empty catalog registered in `src/core/locale-boot.ts`), it is not in
`TRANSLATED_LOCALES`, and it is never written to `obs.locale` — a QA visit
does not leave the browser in pseudo mode.

**Guards:** `tests/ui-reachability.test.cjs` (wiring from the globe button, the
Options list and the URL), `tests/e2e/rtl-ar.spec.ts` (real browser: document
lang, globe label, transformed text, nothing persisted).
