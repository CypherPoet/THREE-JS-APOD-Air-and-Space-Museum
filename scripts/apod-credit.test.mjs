import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

test("the museum reader and HUD hide missing credit without replacing the description", async () => {
  const dir = await mkdtemp(join(tmpdir(), "apod-ui-test-"));
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const previousMatchMedia = globalThis.matchMedia;
  try {
    // Use the real UI module without requiring the Three.js scene or external fonts.
    await writeFile(join(dir, "package.json"), '{"type":"module"}');
    for (const name of ["ui.js", "apod.js"]) {
      await writeFile(join(dir, name), await readFile(new URL(`../src/${name}`, import.meta.url)));
    }
    const nodes = new Map();
    const node = () => ({
      hidden: false,
      textContent: "",
      addEventListener() {},
      querySelector: () => node(),
    });
    globalThis.document = {
      querySelector(id) {
        if (!nodes.has(id)) nodes.set(id, node());
        return nodes.get(id);
      },
      querySelectorAll: () => [],
    };
    globalThis.matchMedia = () => ({ matches: false });
    globalThis.window = { addEventListener() {} };
    const { createUI } = await import(pathToFileURL(join(dir, "ui.js")));
    const ui = createUI();
    const record = { date: "2026-12-14", explanation: "Description stays.", originalUrl: "https://example.com" };
    const check = (id, text, hidden) => {
      assert.equal(nodes.get(id).textContent, text);
      assert.equal(nodes.get(id).hidden, hidden);
    };
    ui.openReader({ ...record, credit: "Example Photographer" });
    ui.setHudCredit("Image · Example Photographer");
    check("#reader-credit", "Image · Example Photographer", false);
    check("#hud-credit", "Image · Example Photographer", false);
    ui.openReader(record);
    ui.setHudCredit("");
    check("#reader-credit", "", true);
    check("#hud-credit", "", true);
    check("#reader-body", record.explanation, false);
  } finally {
    globalThis.document = previousDocument;
    globalThis.window = previousWindow;
    globalThis.matchMedia = previousMatchMedia;
    await rm(dir, { recursive: true, force: true });
  }
});
