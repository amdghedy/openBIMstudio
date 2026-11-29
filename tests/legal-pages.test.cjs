/* Legal pages must exist, be reachable from the UI, stay honest (draft label), and match what the code sends. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const rd = (p) => fs.readFileSync(path.join(root, p), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

const pages = ["privacy", "terms", "eula"];
t("three legal pages exist with a viewport, title and draft/not-legal-advice banner", () => {
  for (const p of pages) {
    const h = rd(`public/legal/${p}.html`);
    assert(/<title>[^<]+<\/title>/.test(h), p + " title");
    assert(/name="viewport"/.test(h), p + " viewport");
    assert(/not legal advice/i.test(h), p + " must say it is not legal advice");
    for (const q of pages) assert(h.includes(`/legal/${q}.html`), `${p} links to ${q}`);
  }
});
t("privacy lists every outbound data flow the source code contains", () => {
  const h = rd("public/legal/privacy.html");
  const src = [rd("src/features/ai-privacy.ts"), rd("src/features/usage-stats.ts")].join("\n");
  for (const host of ["OpenAI", "Anthropic", "Groq", "OpenRouter", "NVIDIA", "Autodesk", "Microsoft", "Dalux", "Google Drive", "Dropbox"]) assert(h.includes(host), "privacy must name " + host);
  for (const w of ["Visit counter", "Country lookup", "Collaboration", "Live IFC", "Password reset", "PBKDF2"]) assert(h.includes(w), "privacy must cover " + w);
  assert(/Off by default/i.test(h), "geo lookup must be described as off by default");
  assert(/VITE_GEO_API/.test(src) && /GEO_API = getEnv\('VITE_GEO_API'\) \?\? ''/.test(src), "geo lookup is still opt-in in code");
});
t("every third-party host the app calls is named in the privacy page", () => {
  const h = rd("public/legal/privacy.html");
  const need = { "graph.microsoft.com": "Microsoft", "developer.api.autodesk.com": "Autodesk", "field.dalux.com": "Dalux", "googleapis.com": "Google", "dropboxapi.com": "Dropbox" };
  const all = fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((f) => String(f).endsWith(".ts")).map((f) => rd("src/" + f)).join("\n");
  for (const [host, name] of Object.entries(need)) if (all.includes(host)) assert(h.includes(name), `${host} is called but ${name} is not in the privacy page`);
});
t("account dialog and menu link to the legal pages", () => {
  const s = rd("src/features/cloud-account.ts");
  assert(s.includes("/legal/terms.html") && s.includes("/legal/privacy.html"), "account UI links");
  assert(/menuItem\(menu, "Privacy & terms"/.test(s), "menu item");
});
t("service worker never serves a legal page as the app shell", () => {
  assert(/pathname\.startsWith\("\/legal\/"\)\) return;/.test(rd("public/sw.js")));
});
t("licence page keeps LibreDWG out of the shipped list and matches LICENSE", () => {
  const h = rd("public/legal/eula.html");
  assert(/LibreDWG<\/strong> \(GPL-3\.0\) is <strong>not<\/strong> shipped/.test(h));
  assert(/MIT License/i.test(rd("LICENSE")) && h.includes("MIT"));
});
console.log(`legal-pages: ${n} passed`);
