import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVQI12P8//8/AwMDEwMDAwMDAwAkBgMBvR7jugAAAABJRU5ErkJggg==";

test("APOD CLI uses the source date, leaves missing credit out, and protects the archive", async () => {
  const dir = await mkdtemp(join(tmpdir(), "apod-cli-"));
  try {
    await mkdir(join(dir, "scripts"));
    const cli = join(dir, "scripts/fetch-apod.mjs");
    await copyFile(new URL("./fetch-apod.mjs", import.meta.url), cli);
    const preload = join(dir, "mock-fetch.mjs");
    await writeFile(preload, `
      import assert from "node:assert/strict";
      globalThis.fetch = async (url) => {
        if (url === "https://science.nasa.gov/wp-json/wp/v2/apod-basic/261215") {
          return Response.json(JSON.parse(process.env.FIXTURE));
        }
        assert.equal(url, "https://example.com/image.png", "unexpected network destination");
        const mode = process.env.IMAGE_MODE;
        if (mode === "html") return new Response("<html>wrong</html>", {headers: {"content-type": "text/html"}});
        return new Response(mode === "bad" ? "not an image" : Buffer.from("${png}", "base64"), {
          headers: {"content-type": "image/png"},
        });
      };
    `);
    const run = (record, mode = "image") => spawnSync(process.execPath, [
      "--import", pathToFileURL(preload).href, cli, "--date=2026-12-15",
    ], {
      encoding: "utf8",
      env: { ...process.env, APOD_DATE: "", FIXTURE: JSON.stringify(record), IMAGE_MODE: mode },
    });
    const archive = join(dir, "data/archive");
    const json = async (path) => JSON.parse(await readFile(path, "utf8"));
    const record = {
      date: "2026-12-16", media_type: "image", title: "Newer exhibit",
      permalink: "https://example.com/newer", hdurl: "https://example.com/image.png",
      explanation: "Description &amp; context.",
      url: "https://example.com/fallback",
    };
    const latest = run(record);
    assert.equal(latest.status, 0, latest.stderr);
    const latestPath = join(archive, "2026-12-16.json");
    const latestEntry = await json(latestPath);
    assert.equal(latestEntry.date, "2026-12-16");
    assert.equal(latestEntry.original_url, "https://example.com/newer");
    assert.equal(latestEntry.explanation, "Description & context.");
    assert.equal(Object.hasOwn(latestEntry, "credit"), false);
    assert.equal(Object.hasOwn(latestEntry, "copyright"), false);
    await assert.rejects(readFile(join(archive, "2026-12-15.json")), { code: "ENOENT" });

    const older = run({
      ...record, date: "2026-12-14", title: "Older exhibit", permalink: "not a URL",
      credit: 'Image Credit: <a href="https://example.com/photographer">Example Photographer</a>',
      copyright: "Example Rights Holder",
    });
    assert.equal(older.status, 0, older.stderr);
    const olderEntry = await json(join(archive, "2026-12-14.json"));
    assert.equal(olderEntry.date, "2026-12-14");
    assert.equal(olderEntry.original_url, "https://example.com/fallback");
    assert.equal(olderEntry.credit, "Example Photographer");
    assert.equal(olderEntry.copyright, "Example Rights Holder");
    const manifestPath = join(dir, "data/manifest.json");
    const manifest = await json(manifestPath);
    assert.equal(manifest.latest, "2026-12-16");
    assert.deepEqual(manifest.entries, ["2026-12-16", "2026-12-14"]);

    const jpegPath = join(archive, "2026-12-16.jpg");
    const jpeg = await readFile(jpegPath);
    assert.deepEqual([...jpeg.subarray(0, 3)], [255, 216, 255]);
    const fileNames = await readdir(archive);
    assert.equal(run({ ...record, media_type: "video" }).status, 0);
    for (const mode of ["html", "bad"]) {
      const failed = run({ ...record, title: "Must not replace the current exhibit" }, mode);
      assert.equal(failed.status, 1, failed.stdout);
    }
    assert.deepEqual(await readdir(archive), fileNames);
    assert.deepEqual(await json(manifestPath), manifest);
    assert.deepEqual(await json(latestPath), latestEntry);
    assert.deepEqual(await readFile(jpegPath), jpeg);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
