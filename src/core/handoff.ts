import { readFileSync } from "node:fs";
import { parse } from "yaml";
import {
  AiFramingSchema,
  AiPacingSchema,
  SoundCueSchema,
} from "../schema/rundown-v2.js";
import { TEMPLATES, type TemplateDefinition } from "./template-library.js";

/**
 * "Copy for AI" handoff: a self-contained prompt a user pastes into a frontier
 * chat model (ChatGPT, enterprise Copilot, ...) together with a handwritten
 * service plan. The model then answers with one Rundown v2 YAML file.
 *
 * The venue section is generated at runtime from an optional venue profile
 * YAML (VENUE_PROFILE_PATH). Only allow-listed fields are copied, and anything
 * that looks like a network address or a secret is dropped, so no venue IPs,
 * logins or PINs end up in the handoff text.
 */

/** Keep each pasted part under this many characters (typical chat paste limit). */
export const HANDOFF_PART_LIMIT = 12000;

export interface VenueItem {
  id: string;
  label: string;
  notes?: string;
}

export interface VenueProfile {
  name?: string;
  church?: string;
  cameras: Array<VenueItem & { presets: string[] }>;
  switcherInputs: VenueItem[];
  screens: VenueItem[];
  graphicsTemplates: VenueItem[];
  hymnPrefixes: VenueItem[];
  tallyUnits: VenueItem[];
}

export const DEFAULT_VENUE: VenueProfile = {
  cameras: [
    { id: "1", label: "Wide altar and sanctuary", presets: ["altar", "wide"] },
    { id: "2", label: "Pulpit (saarnatuoli) and lectern", presets: ["pulpit", "ambo"] },
    { id: "3", label: "Organ loft and choir", presets: ["organ"] },
  ],
  switcherInputs: [],
  screens: [],
  graphicsTemplates: [],
  hymnPrefixes: [],
  tallyUnits: [],
};

const IP_LIKE = /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/;

function cleanString(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const s = String(value).trim();
  if (!s || IP_LIKE.test(s) || /^https?:\/\//i.test(s)) return undefined;
  return s;
}

function cleanItems(raw: unknown): VenueItem[] {
  if (!Array.isArray(raw)) return [];
  const out: VenueItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const id = cleanString(rec.id);
    const label = cleanString(rec.label) ?? id;
    if (!id || !label) continue;
    const notes = cleanString(rec.notes);
    out.push({ id, label, ...(notes ? { notes } : {}) });
  }
  return out;
}

/** Allow-list only the fields the handoff uses; drop network addresses and secrets. */
export function sanitizeVenueProfile(raw: unknown): VenueProfile {
  const rec = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cameras = Array.isArray(rec.cameras)
    ? rec.cameras
        .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
        .map((c) => {
          const base = cleanItems([c])[0];
          const presets = Array.isArray(c.presets)
            ? c.presets.map(cleanString).filter((p): p is string => !!p)
            : [];
          return base ? { ...base, presets } : undefined;
        })
        .filter((c): c is VenueProfile["cameras"][number] => !!c)
    : [];
  return {
    name: cleanString(rec.name),
    church: cleanString(rec.church),
    cameras,
    switcherInputs: cleanItems(rec.switcherInputs),
    screens: cleanItems(rec.screens),
    graphicsTemplates: cleanItems(rec.graphicsTemplates),
    hymnPrefixes: cleanItems(rec.hymnPrefixes),
    tallyUnits: cleanItems(rec.tallyUnits),
  };
}

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const asList = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];

/** Default preset names for the standard camera positions (not part of the site profile). */
const STANDARD_PRESETS: Record<string, string[]> = {
  "1": ["altar", "wide"],
  "2": ["pulpit", "ambo"],
  "3": ["organ"],
};

/**
 * Map the Pi Ecosystem site profile (piecosystem site-profile-spec, e.g. the
 * keskuskirkko venue-profile.yaml) to the venue view. Only labels and ids are
 * taken. Addresses, ports, stream URLs and credentials are never read.
 */
export function fromSiteProfile(raw: unknown): VenueProfile {
  const root = asRecord(raw);
  const venue = asRecord(root.venue);
  const devices = asRecord(root.devices);
  const switcher = asRecord(devices.videoSwitcher);
  const matrix = asRecord(devices.videoMatrix);
  const tallies = asRecord(devices.tallies);

  const cameras = asList(devices.cameras).flatMap((c) => {
    const num = String(c.id ?? "").match(/(\d+)$/)?.[1];
    const label = cleanString(c.name) ?? cleanString(c.id);
    if (!num || !label) return [];
    return [{ id: num, label, presets: STANDARD_PRESETS[num] ?? [] }];
  });

  const inputsRec = asRecord(switcher.inputs);
  const switcherInputs: VenueItem[] = Object.entries(inputsRec).flatMap(([key, value]) => {
    const e = asRecord(value);
    if (e.status === "unused") return [];
    const label = cleanString(e.role) ?? cleanString(e.name);
    return label ? [{ id: key, label }] : [];
  });

  const outputsRec = asRecord(matrix.outputs);
  const screens: VenueItem[] = Object.entries(outputsRec).flatMap(([key, value]) => {
    const e = asRecord(value);
    const label = cleanString(e.name);
    const notes = cleanString(e.description);
    return label ? [{ id: key, label, ...(notes ? { notes } : {}) }] : [];
  });

  const tallyUnits: VenueItem[] = asList(tallies.units).flatMap((u) => {
    const id = cleanString(u.id);
    const target = cleanString(u.targetCamera);
    return id ? [{ id, label: target ? `tally for camera ${target}` : `tally unit ${id}` }] : [];
  });

  return sanitizeVenueProfile({
    name: venue.name,
    cameras,
    switcherInputs,
    screens,
    tallyUnits,
    graphicsTemplates: [],
    hymnPrefixes: [],
  });
}

/** Read the venue profile from VENUE_PROFILE_PATH. Returns null when unset or unreadable. */
export function loadVenueProfile(path: string | undefined): VenueProfile | null {
  if (!path) return null;
  try {
    const raw = parse(readFileSync(path, "utf8"));
    const isSiteProfile = !!raw && typeof raw === "object" && "devices" in raw;
    return isSiteProfile ? fromSiteProfile(raw) : sanitizeVenueProfile(raw);
  } catch {
    return null;
  }
}

export interface HandoffOptions {
  serviceTypeId?: string;
  venue?: VenueProfile | null;
  templates?: TemplateDefinition[];
}

export interface HandoffResult {
  serviceType: { id: string; name: string; description: string };
  venueSource: "profile" | "defaults";
  parts: string[];
  totalChars: number;
  withinLimit: boolean;
}

function list(items: VenueItem[], fallback: string): string[] {
  if (items.length === 0) return [fallback];
  return items.map((i) => `- \`${i.id}\`: ${i.label}${i.notes ? ` (${i.notes})` : ""}`);
}

function renderVenue(venue: VenueProfile, source: "profile" | "defaults"): string {
  const lines: string[] = ["## Venue specification", ""];
  if (source === "defaults") {
    lines.push("_No venue profile is configured on this server, so these are the standard defaults. Use only the ids listed here._", "");
  }
  if (venue.name || venue.church) {
    lines.push(`Venue: ${[venue.name, venue.church].filter(Boolean).join(", ")}`, "");
  }
  lines.push("**Cameras** (use `cam: { id, preset }`):");
  if (venue.cameras.length === 0) lines.push("- none defined");
  for (const c of venue.cameras) {
    const presets = c.presets.length ? c.presets.join(", ") : "no named presets";
    lines.push(`- camera \`${c.id}\`: ${c.label}. Presets: ${presets}`);
  }
  lines.push("", "**Video switcher inputs** (use `switch: { cut | preview: <id> }`):");
  lines.push(...list(venue.switcherInputs, "- use camera ids 1-3 as inputs"));
  lines.push("", "**Screens and outputs**:");
  lines.push(...list(venue.screens, "- none defined"));
  lines.push("", "**Graphics templates** (use `graphic: { template: <id> }`):");
  lines.push(...list(venue.graphicsTemplates, "- none defined; use `graphic` with role/name/title only"));
  lines.push("", "**Hymnal prefixes** (for `pipgm: { hymn }`, e.g. `VK123`):");
  lines.push(...list(venue.hymnPrefixes, "- use the plain hymn number"));
  lines.push("", "**Tally units** (use `tally: { unit, state }`):");
  lines.push(...list(venue.tallyUnits, "- none defined"));
  return lines.join("\n");
}

function renderServiceType(template: TemplateDefinition): string {
  const sections: Array<{ name: string; titles: string[] }> = [];
  for (const item of template.rundown.rundown) {
    const name = item.section ?? "Muu";
    let bucket = sections.find((s) => s.name === name);
    if (!bucket) {
      bucket = { name, titles: [] };
      sections.push(bucket);
    }
    if (item.title) bucket.titles.push(item.title);
  }
  const lines = [
    `## Service type: ${template.name}`,
    "",
    template.description,
    "",
    "Expected outline (adapt to the plan; drop items the plan does not have):",
  ];
  for (const s of sections) {
    lines.push(`- **${s.name}**: ${s.titles.join(" · ")}`);
  }
  return lines.join("\n");
}

function renderTask(serviceName: string): string {
  return [
    "# Pi Rundown handoff: " + serviceName,
    "",
    "You will write a service rundown file for Pi Rundown, a Rundown v2 YAML format used by a Finnish Lutheran church (Riihimäen Keskuskirkko). The user pastes a handwritten service plan after this text.",
    "",
    "Your answer must be ONE YAML file in a single fenced ```yaml block, with no commentary before or after it. Read the schema guide below before you write.",
    "",
    "## Rules",
    "- Use Lutheran liturgical order and Finnish titles for items. Keep ids in ASCII snake_case and unique.",
    "- Use only the camera ids, presets, templates and hymn prefixes listed in the venue specification. If the plan needs something that is not listed, put it in `notes` and do not invent ids.",
    "- Never write IP addresses, passwords, PINs, tokens or URLs with credentials.",
    "- Put hymn numbers in `preflight.variables` (hymn_1, hymn_2, ...) and refer to them as `{{hymn_1}}`.",
    "- Use only the cue types and action keys from the schema guide.",
    "- If something in the plan is unclear, make the most sensible choice and list it in a YAML comment at the top of the file.",
  ].join("\n");
}

function renderSchemaGuide(): string {
  const pacing = AiPacingSchema.options.join(", ");
  const framing = AiFramingSchema.options.join(", ");
  const soundEvents = SoundCueSchema.shape.event.options.join(", ");
  return [
    "## Rundown v2 schema guide",
    "",
    "**Top level**",
    "- `version: 2` (required, must be the number 2)",
    "- `title` (required, text)",
    "- `service`, `church`, `date` (YYYY-MM-DD) (optional)",
    "- `ai` (optional): global camera and tone instructions. Object with `pacing`, `style`, `guidelines` (list), `constraints`, `cameraRoles` (map camera id to role).",
    "- `preflight` (optional): `variables` map, and `fetch` list of `{ connector, request }`.",
    "- `rundown` (required, non-empty list of items)",
    "",
    "**Item** (each entry of `rundown`)",
    "- `id`, `title`, `section`, `notes` (all optional but recommended)",
    "- `cue` (optional): when the item starts. See cue types.",
    "- `actions` (list): what happens. Each action is one object or a shorthand string such as `cam:1:preset:altar`.",
    "- `subitems` (optional): list of `{ id, title, notes, duration }`.",
    "- `items` (optional): nested items.",
    "- `ai` (optional): per-item camera hints: `instructions`, `framing` (" + framing + "), `pacing` (" + pacing + "), `preferredCameras`, `minDurationSec`.",
    "",
    "**Cue types** (`cue.type`)",
    "- `phrase`: `phrase` text matched exactly. Optional `caseSensitive`.",
    "- `fuzzy`: `phrase` plus `threshold` from 0 to 1 (default 0.8).",
    "- `regex`: `pattern`, optional `flags` (default `i`).",
    "- `sound`: `event` one of " + soundEvents + "; optional `duration_ms`.",
    "- `manual`: operator presses Next.",
    "- `all` / `any`: `conditions` list of single cues.",
    "- All cues may set `mode` (`next`, `skip`, `any`) and `cooldown_ms`.",
    "",
    "**Action keys**",
    "- `cam: { id, preset, move, speed, zoom }`",
    "- `switch: { cut, preview, program, auto, dsk, state, ftb }`",
    "- `tally: { unit, cue, state }` with state `pgm`, `prv` or `off`",
    "- `pipgm: { hymn, slide, ftb }`",
    "- `graphic: { template, action (show|hide|clear), role, name, title, scripture, text, duration_sec }`",
    "- `var: { key: value }`",
    "- `fetch: { connector, request }`",
    "- `delay: { ms }`",
    "- `alternate: { ... }`: alternate between cameras while speech or music plays",
    "",
    "**Example (short)**",
    "```yaml",
    "version: 2",
    'title: "Päiväjumalanpalvelus"',
    'service: "Päiväjumalanpalvelus"',
    'church: "Riihimäen Keskuskirkko"',
    'date: "2026-12-13"',
    "ai:",
    "  pacing: liturgical",
    "preflight:",
    "  variables:",
    '    hymn_1: "332"',
    "rundown:",
    '  - id: alkusoitto',
    '    title: "Alkusoitto"',
    '    section: "Johdanto"',
    "    cue:",
    "      type: sound",
    "      event: music_stop",
    "    actions:",
    "      - cam: { id: 1, preset: altar }",
    "      - switch: { cut: 1 }",
    '  - id: alkuvirsi',
    '    title: "Alkuvirsi"',
    '    section: "Johdanto"',
    "    cue:",
    "      type: manual",
    "    actions:",
    "      - pipgm: { hymn: \"{{hymn_1}}\" }",
    "```",
    "",
    "## Final check before you answer",
    "- `version` is 2 and `rundown` is not empty.",
    "- Every id is unique and every cue type is in the list above.",
    "- Only venue ids from the venue specification are used.",
    "- The answer is only the YAML in one fenced block.",
  ].join("\n");
}

/** Build the handoff text. Returns one part if it fits the limit, otherwise two. */
export function buildHandoff(options: HandoffOptions = {}): HandoffResult {
  const templates = options.templates ?? TEMPLATES;
  const template =
    templates.find((t) => t.id === options.serviceTypeId) ?? templates[0];
  if (!template) throw new Error("No service templates are available");

  const venue = options.venue ?? DEFAULT_VENUE;
  const venueSource: "profile" | "defaults" = options.venue ? "profile" : "defaults";
  const serviceName = template.rundown.service ?? template.name;

  const part1 = [
    renderTask(serviceName),
    renderVenue(venue, venueSource),
    renderServiceType(template),
  ].join("\n\n");
  const part2 = renderSchemaGuide();

  const joined = part1 + "\n\n" + part2;
  const parts =
    joined.length <= HANDOFF_PART_LIMIT
      ? [joined]
      : [
          part1 + "\n\n_This handoff continues in Part 2 (schema guide). Paste both parts together._",
          "# Pi Rundown handoff: " + serviceName + " (Part 2 of 2)\n\n" + part2,
        ];

  return {
    serviceType: { id: template.id, name: template.name, description: template.description },
    venueSource,
    parts,
    totalChars: parts.reduce((n, p) => n + p.length, 0),
    withinLimit: parts.every((p) => p.length <= HANDOFF_PART_LIMIT),
  };
}
