// Instinct link: the button that opens the live chat with Instinct.
//
// Static pins, in the style of tests/cad-images-panel.test.cjs: the module is
// read from disk and the facts that make the feature work are asserted
// against the source. The one thing this suite cannot prove is what a phone
// does with an sms: link, so it pins the exact href instead.
const fs = require("fs");
const path = require("path");

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log("FAIL " + name); } };

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const mod = read("src/features/instinct-link.ts");
const worker = read("worker/auth.ts");
const userState = read("src/features/user-state.ts");
const en = JSON.parse(read("src/locales/en.json"));
const cloudAccount = read("src/features/cloud-account.ts");

// 1. the line, in one place
ok("Instinct's number is defined once", (mod.match(/INSTINCT_NUMBER = "\+16283048497"/g) || []).length === 1);
ok("the sms href is built from it", mod.includes("INSTINCT_SMS_HREF = `sms:${INSTINCT_NUMBER}`"));
ok("no second copy of the digits", (mod.match(/\+16283048497/g) || []).length === 1);

// 2. iOS opens Messages, everyone else gets the app
ok("iOS user agents are matched", /\/iPad\|iPhone\|iPod\//.test(mod));
ok("iPadOS desktop UA is handled", mod.includes('platform === "MacIntel" && maxTouchPoints > 1'));
ok("Android gets the Play store", mod.includes("INSTINCT_APP_ANDROID") && mod.includes("play.google.com/store/apps/details?id=co.instinct.mobile"));
ok("iOS store link is the App Store page", mod.includes("apps.apple.com/us/app/instinct-personal-assistant/id6759595676"));

// 3. nothing pretends Instinct has an API
ok("no fetch to Instinct", !/fetch\(\s*["'`]https?:\/\/(?!\/)/.test(mod));
ok("no embedded frame", !/iframe|postMessage/.test(mod));
ok("the dialog says the chat is not in the page", /Nothing is embedded in this page/.test(read("src/locales/en.json")));

// 4. the number is stored against the account
ok("pref key constant", mod.includes('INSTINCT_PHONE_KEY = "obs.instinct.phone"'));
ok("worker whitelists the key", /USER_PREF_KEYS[\s\S]{0,700}"obs\.instinct\.phone"/.test(worker));
ok("client whitelists the key", /USER_PREF_KEYS[\s\S]{0,900}"obs\.instinct\.phone"/.test(userState));

// 5. numbers are stored one way
ok("normalizer keeps plus and digits", mod.includes('return `+${digits}`'));
ok("normalizer rejects junk", mod.includes('/^[+()\\d\\s.-]+$/'));
ok("normalizer bounds the length", mod.includes("digits.length < 8 || digits.length > 15"));

// 6. no mount point: the owner asked for the button off the platform, so the
// module stays (it still works, and its other assertions still hold) but nothing
// imports or mounts it. If it is ever re-mounted, this pair fails on purpose.
ok("cloud account no longer imports the mount", !/mountInstinctButton/.test(cloudAccount));
ok("no shell surface mounts the button", !/mountInstinctButton\(/.test(
  ["src/features/cloud-account.ts", "src/shell/shell.ts", "src/shell/ribbon.ts", "src/shell/home-screen.ts"]
    .map((rel) => read(rel)).join("\n"),
));
ok("the button is hidden while signed out", /if \(host\.isConnected && sessionUser\) renderButton\(host\)/.test(mod));

// 7. every string the module asks for exists in the catalogue
const keys = [...mod.matchAll(/(?<![A-Za-z0-9_$.])t\("([^"]+)"/g)].map((m) => m[1]);
ok("module asks for strings", keys.length > 10);
const has = (key) => key.split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), en) != null;
for (const k of keys) ok("catalogue has " + k, has(k));

console.log(`\ninstinct-link: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
