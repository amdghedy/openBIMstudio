/**
 * The assistant's revisions tool.
 *
 * The project brief counts revisions; it cannot say which one is current, what
 * it covered or who issued it. This asserts the tool exists, is dispatched, is
 * read-only, and answers from the same summary the Revision history panel draws,
 * so the assistant and the panel can never tell different stories.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const tools = readFileSync(new URL("../src/features/ai-tools.ts", import.meta.url), "utf8");
const chat = readFileSync(new URL("../src/features/ai-chat.ts", import.meta.url), "utf8");

assert.ok(tools.includes('name: "list_revisions"'), "the tool is offered to the model");
assert.ok(tools.includes('case "list_revisions": return await listRevisionsTool();'), "it is dispatched");
assert.ok(/async function listRevisionsTool\(\)/.test(tools), "it has an implementation");

const impl = tools.slice(tools.indexOf("async function listRevisionsTool()"), tools.indexOf("async function listOverdueIssuesTool()"));
assert.ok(impl.includes("summarizeRevisions(revMod.listAllRevisions(), sheetsMod.listSheets())"), "it reads the shared summary");
assert.ok(impl.includes("formatRevisionHistory(history)"), "its answer is the shared text, not a second wording");
assert.ok(!/addRevisionRecord|updateRevisionRecord|removeRevisionRecord/.test(impl), "it cannot write a revision");
assert.ok(impl.includes("try {") && impl.includes("catch (e)"), "a missing store returns an error instead of throwing");

assert.ok(chat.includes("list_revisions"), "the prompt routes revision questions to the tool");
assert.ok(chat.includes("get_project_brief only counts revisions"), "the prompt says why the tool exists");

console.log("revision-tool: 9 assertions passed");
