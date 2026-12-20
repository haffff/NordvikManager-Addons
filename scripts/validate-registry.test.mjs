// The registry check run on every pull request: addons.json against the local schemas,
// plus what a schema can't say (unique keys, known categories and dependencies, release
// links that are real release assets).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadSchemas, validateRegistry, checkReleaseInfo, checkReadme, fetchWithRetry, replacedStepWarnings } from "./validate-registry.mjs";

const schemas = loadSchemas();

const addon = (over = {}) => ({
  name: "Some Addon",
  key: "someaddon",
  dependencies: [],
  categories: ["theme"],
  description: "",
  version: "0.0.1",
  author: "haffff",
  repositoryUrl: "https://github.com/haffff/Some-Addon",
  releaseUrl: "https://github.com/haffff/Some-Addon/releases/download/0.0.1/some.zip",
  license: "MIT",
  ...over,
});

const registry = (...repository) => ({
  name: "Test",
  description: "",
  categories: [{ key: "theme", name: "Themes" }],
  repository,
});

const messages = (reg) => validateRegistry(reg, schemas);

test("the registry in this repo is valid", async () => {
  const fs = await import("node:fs");
  const reg = JSON.parse(fs.readFileSync(new URL("../addons.json", import.meta.url), "utf8"));
  assert.deepEqual(messages(reg), []);
});

test("a valid registry has no errors", () => {
  assert.deepEqual(messages(registry(addon(), addon({ key: "other" }))), []);
});

test("schema violations are reported with the addon's key", () => {
  const errors = messages(registry(addon({ name: "<b>Fifth Edition</b>" })));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /someaddon/);
  assert.match(errors[0], /name/);
});

test("registry entries need the fields an info.json may leave out", () => {
  for (const field of ["releaseUrl", "dependencies", "description", "author", "license", "repositoryUrl"]) {
    const { [field]: _, ...entry } = addon();
    assert.match(messages(registry(entry)).join("\n"), new RegExp(field), field);
  }
});

test("a key may appear only once", () => {
  assert.match(messages(registry(addon(), addon())).join("\n"), /duplicate key "someaddon"/);
});

test("categories must be listed in the registry's categories", () => {
  assert.match(messages(registry(addon({ categories: ["game-system"] }))).join("\n"), /unknown category "game-system"/);
});

test("dependencies must be addons in the registry", () => {
  const errors = messages(registry(addon({ dependencies: [{ key: "missing" }] })));
  assert.match(errors.join("\n"), /depends on "missing"/);
  assert.deepEqual(messages(registry(addon({ dependencies: [{ key: "other" }] }), addon({ key: "other" }))), []);
});

test("built-in addons may be dependencies though the registry doesn't list them", () => {
  assert.deepEqual(messages(registry(addon({ dependencies: [{ key: "basics" }] }))), []);
});

// The installer refuses these; a registry holding one would offer addons nobody can install.
test("dependencies may not form a circle", () => {
  const errors = messages(registry(
    addon({ key: "a", dependencies: [{ key: "b" }] }),
    addon({ key: "b", dependencies: [{ key: "c" }] }),
    addon({ key: "c", dependencies: [{ key: "a" }] }),
  ));
  assert.equal(errors.filter((e) => /circle/.test(e)).length, 1, errors.join("\n"));
  assert.match(errors.join("\n"), /a → b → c → a/);
});

test("an addon may not depend on itself", () => {
  assert.match(messages(registry(addon({ key: "a", dependencies: [{ key: "a" }] }))).join("\n"), /a → a/);
});

test("a shared dependency is not a circle", () => {
  assert.deepEqual(messages(registry(
    addon({ key: "a", dependencies: [{ key: "b" }, { key: "c" }] }),
    addon({ key: "b", dependencies: [{ key: "d" }] }),
    addon({ key: "c", dependencies: [{ key: "d" }] }),
    addon({ key: "d" }),
  )), []);
});

test("the release link must be a release asset, never a source archive", () => {
  for (const releaseUrl of [
    "https://api.github.com/repos/haffff/Some-Addon/zipball/0.0.1",
    "https://github.com/haffff/Some-Addon/archive/refs/tags/0.0.1.zip",
    "https://github.com/haffff/Some-Addon/releases/download/0.0.1/some.tar.gz",
    "https://example.com/some.zip",
  ]) {
    assert.match(messages(registry(addon({ releaseUrl }))).join("\n"), /releaseUrl/, releaseUrl);
  }
});

test("the repository link must be a GitHub repository", () => {
  assert.match(messages(registry(addon({ repositoryUrl: "https://example.com/x" }))).join("\n"), /repositoryUrl/);
});

test("a downloaded release must hold the entry's key and version", () => {
  const entry = addon();
  assert.deepEqual(checkReleaseInfo(entry, { key: "someaddon", version: "0.0.1" }), []);
  assert.match(checkReleaseInfo(entry, { key: "someaddon", version: "0.0.2" }).join(), /version 0\.0\.2/);
  assert.match(checkReleaseInfo(entry, { key: "other", version: "0.0.1" }).join(), /key "other"/);
  assert.match(checkReleaseInfo(entry, null).join(), /no info\.json/);
});

// Installing reads the zip's list; the app shows the registry's. They must say the same.
test("a downloaded release must list the entry's dependencies", () => {
  const entry = addon({ dependencies: [{ key: "dnd5e", version: "0.0.4" }, { key: "basics" }] });
  const same = { key: "someaddon", version: "0.0.1", dependencies: [{ key: "basics" }, { key: "dnd5e", version: "0.0.4" }] };
  assert.deepEqual(checkReleaseInfo(entry, same), []);
  assert.match(checkReleaseInfo(entry, { ...same, dependencies: [{ key: "basics" }] }).join(), /dependencies/);
  assert.match(checkReleaseInfo(entry, { ...same, dependencies: [{ key: "basics" }, { key: "dnd5e", version: "0.0.5" }] }).join(), /dnd5e 0\.0\.5/);
  assert.deepEqual(checkReleaseInfo(addon(), { key: "someaddon", version: "0.0.1" }), [], "no list counts as none");
});

test("a readme is optional; when given it is a markdown file on raw.githubusercontent.com", () => {
  const ok = "https://raw.githubusercontent.com/haffff/Some-Addon/0.0.1/README.md";
  assert.deepEqual(messages(registry(addon({ readme: ok }))), []);
  for (const bad of [
    "https://github.com/haffff/Some-Addon/blob/0.0.1/README.md",
    "http://raw.githubusercontent.com/haffff/Some-Addon/0.0.1/README.md",
    "https://raw.githubusercontent.com/haffff/Some-Addon/0.0.1/notes.txt",
    "https://example.com/README.md",
  ]) {
    assert.match(messages(registry(addon({ readme: bad }))).join(" | "), /readme/, bad);
  }
});

test("a downloaded readme must answer and stay small", () => {
  const entry = addon({ readme: "https://raw.githubusercontent.com/haffff/Some-Addon/0.0.1/README.md" });
  assert.deepEqual(checkReadme(entry, { status: 200, size: 2000 }), []);
  assert.match(checkReadme(entry, { status: 404, size: 0 }).join(), /readme answers 404/);
  assert.match(checkReadme(entry, { status: 200, size: 600 * 1024 }).join(), /512 KB/);
});

// GitHub's download servers sometimes answer 5xx (a 504 failed a pull request that didn't
// touch addons.json): those and network errors are asked again; real answers are not.
const fakeFetch = (answers) => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return { status: next, ok: next >= 200 && next < 300 };
  };
  return { calls, fetchImpl };
};
const noSleep = async () => {};

test("a 5xx or 429 is asked again, and the later answer counts", async () => {
  const { calls, fetchImpl } = fakeFetch([504, 502, 200]);
  const response = await fetchWithRetry("https://x/a.zip", { fetchImpl, sleep: noSleep });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 3);

  const limited = fakeFetch([429, 200]);
  assert.equal((await fetchWithRetry("https://x/a.zip", { fetchImpl: limited.fetchImpl, sleep: noSleep })).status, 200);
});

test("a network error is asked again", async () => {
  const { calls, fetchImpl } = fakeFetch([new Error("socket hang up"), 200]);
  assert.equal((await fetchWithRetry("https://x/a.zip", { fetchImpl, sleep: noSleep })).status, 200);
  assert.equal(calls.length, 2);
});

test("a 404 or other client error is not asked again", async () => {
  const { calls, fetchImpl } = fakeFetch([404]);
  assert.equal((await fetchWithRetry("https://x/a.zip", { fetchImpl, sleep: noSleep })).status, 404);
  assert.equal(calls.length, 1);
});

test("after the last attempt the last answer (or error) is what counts", async () => {
  const failing = fakeFetch([503, 503, 503, 503]);
  assert.equal((await fetchWithRetry("https://x/a.zip", { fetchImpl: failing.fetchImpl, sleep: noSleep })).status, 503);
  assert.equal(failing.calls.length, 3);

  const down = fakeFetch([new Error("a"), new Error("b"), new Error("still down")]);
  await assert.rejects(fetchWithRetry("https://x/a.zip", { fetchImpl: down.fetchImpl, sleep: noSleep }), /still down/);
});

test("waits longer before each new attempt", async () => {
  const waits = [];
  const { fetchImpl } = fakeFetch([500, 500, 500]);
  await fetchWithRetry("https://x/a.zip", { fetchImpl, sleep: async (ms) => waits.push(ms) });
  assert.equal(waits.length, 2);
  assert.ok(waits[0] > 0 && waits[1] > waits[0]);
});

test("warns about replaced step types in a release's actions, inside blocks and in text content too", () => {
  const entry = { key: "someaddon" };
  const actions = [
    { file: "Actions/show.json", action: { content: [{ Type: "If", Data: { Then: [{ Type: "ChangeMap", Data: {} }] } }] } },
    { file: "Actions/text.json", action: { content: JSON.stringify([{ Type: "ChangeMap", Data: {} }, { Type: "ChangeMap", Data: {} }]) } },
    { file: "Actions/new.json", action: { content: [{ Type: "Map", Data: { Operation: "Show" } }] } },
    { file: "Actions/odd.json", action: { content: "not json" } },
  ];

  const warnings = replacedStepWarnings(entry, actions);

  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /\[someaddon\] Actions\/show\.json uses ChangeMap.*Map with Operation "Show"/);
  assert.match(warnings[1], /Actions\/text\.json/);
});

test("warns about every step type folded into a step with an Operation", () => {
  const warnings = replacedStepWarnings({ key: "someaddon" }, [
    { file: "Actions/fight.json", action: { content: [{ Type: "NextTurn", Data: {} }, { Type: "UpdateElement", Data: {} }, { Type: "SetResource", Data: {} }] } },
  ]);

  assert.equal(warnings.length, 3);
  assert.match(warnings.join("\n"), /NextTurn.*TurnOrder with Operation "Next"/);
  assert.match(warnings.join("\n"), /UpdateElement.*Rotation/);
});
