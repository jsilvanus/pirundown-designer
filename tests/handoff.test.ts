import { test } from "node:test";
import assert from "node:assert";
import { buildHandoff, sanitizeVenueProfile, fromSiteProfile, HANDOFF_PART_LIMIT } from "../src/core/handoff.js";
import { createServer } from "../src/server.js";
import { loadConfig } from "../src/config.js";

test("handoff: sanitizer drops IP addresses, URLs and unknown secret fields", () => {
  const venue = sanitizeVenueProfile({
    name: "Keskuskirkko",
    password: "hunter2",
    cameras: [
      { id: "1", label: "Alttari", presets: ["altar", "192.168.1.21", "https://cam.local"], ip: "192.168.1.21" },
    ],
    switcherInputs: [{ id: "3", label: "Pi1", notes: "10.0.0.5" }],
    screens: [{ id: "http://evil", label: "x" }],
  });
  const text = JSON.stringify(venue);
  assert.ok(!text.includes("192.168"));
  assert.ok(!text.includes("hunter2"));
  assert.ok(!text.includes("https://"));
  assert.deepStrictEqual(venue.cameras[0].presets, ["altar"]);
  assert.strictEqual(venue.switcherInputs[0].notes, undefined);
  assert.strictEqual(venue.screens.length, 0);
});

test("handoff: default venue and both service types render guide and outline", () => {
  for (const id of ["messu", "sanajumalanpalvelus"]) {
    const h = buildHandoff({ serviceTypeId: id });
    const all = h.parts.join("\n");
    assert.strictEqual(h.serviceType.id, id);
    assert.strictEqual(h.venueSource, "defaults");
    assert.ok(all.includes("## Venue specification"));
    assert.ok(all.includes("camera `1`"));
    assert.ok(all.includes("## Rundown v2 schema guide"));
    assert.ok(all.includes("Rundown v2"));
    assert.ok(all.includes("```yaml"));
    assert.ok(h.withinLimit);
  }
});

test("handoff: unknown service falls back to the first template, large venue splits into two parts", () => {
  const big = sanitizeVenueProfile({
    cameras: Array.from({ length: 60 }, (_, i) => ({
      id: String(i + 1),
      label: "Kamera ".repeat(20) + i,
      presets: ["altar", "ambo", "pulpit", "organ", "wide"],
    })),
  });
  const h = buildHandoff({ serviceTypeId: "nope", venue: big });
  assert.strictEqual(h.venueSource, "profile");
  assert.strictEqual(h.parts.length, 2);
  assert.ok(h.parts[1].includes("Part 2 of 2"));
  // 60 cameras is far beyond a real venue, so the flag tells the user the part is too long
  assert.strictEqual(h.withinLimit, false);
});

test("handoff: default handoff fits in a single part under the paste limit", () => {
  const h = buildHandoff({ serviceTypeId: "messu" });
  assert.strictEqual(h.parts.length, 1);
  assert.ok(h.totalChars <= HANDOFF_PART_LIMIT);
});

test("handoff: /api/v1/handoff returns JSON, markdown download and 404", async () => {
  const app = await createServer(loadConfig());

  const json = await app.inject({ method: "GET", url: "/api/v1/handoff?service=messu" });
  assert.strictEqual(json.statusCode, 200);
  assert.strictEqual(JSON.parse(json.body).serviceType.id, "messu");

  const md = await app.inject({
    method: "GET",
    url: "/api/v1/handoff?service=sanajumalanpalvelus&format=markdown&download=1",
  });
  assert.strictEqual(md.statusCode, 200);
  assert.match(String(md.headers["content-type"]), /text\/markdown/);
  assert.match(String(md.headers["content-disposition"]), /pirundown-handoff-sanajumalanpalvelus\.md/);
  assert.ok(md.body.startsWith("# Pi Rundown handoff"));

  const missing = await app.inject({ method: "GET", url: "/api/v1/handoff?service=nope" });
  assert.strictEqual(missing.statusCode, 404);
});

test("handoff: site profile maps cameras, inputs, outputs and tallies without addresses or credentials", () => {
  const venue = fromSiteProfile({
    schema: 1,
    venue: { name: "Testikirkko", city: "Testi" },
    devices: {
      videoSwitcher: {
        ip: "192.0.2.20",
        inputs: {
          1: { name: "KAM1", role: "Alttari PTZ camera" },
          5: { name: "Unused", status: "unused" },
        },
      },
      cameras: [
        { id: "cam-1", name: "Alttarikamera (Camera 1)", ip: "192.0.2.21", streaming: { pushUrl: "rtmp://192.0.2.21/live" } },
      ],
      videoMatrix: {
        outputs: { 1: { name: "Sali Vasen", sink: "Projector", description: "Left screen" } },
      },
      encoder: { credentials: { user: "admin", password: "hunter2" } },
      tallies: { units: [{ id: 1, targetCamera: "cam-1" }] },
    },
  });
  const text = JSON.stringify(venue);
  assert.ok(!text.includes("192.0.2"));
  assert.ok(!text.includes("hunter2"));
  assert.ok(!text.includes("rtmp"));
  assert.strictEqual(venue.name, "Testikirkko");
  assert.deepStrictEqual(venue.cameras[0], { id: "1", label: "Alttarikamera (Camera 1)", presets: ["altar", "wide"] });
  assert.deepStrictEqual(venue.switcherInputs, [{ id: "1", label: "Alttari PTZ camera" }]);
  assert.strictEqual(venue.screens[0].label, "Sali Vasen");
  assert.strictEqual(venue.tallyUnits[0].id, "1");
});
