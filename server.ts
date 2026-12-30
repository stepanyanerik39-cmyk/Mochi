import "dotenv/config";
import express, { type Request, type Response } from "express";
import path from "path";
import { fileURLToPath } from "url";
import { Script } from "node:vm";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  getInstallPs1Source,
  getInstallShSource,
  getMochiCodeCliSource,
  getMochiOverlayPySource,
} from "./mochiCodeBundle.ts";
import { createPluginRouter } from "./pluginRoutes.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

type BrainMode = "fast" | "smart" | "max";

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

interface TrainingExample {
  question: string;
  answer: string;
}

interface KnowledgeDoc {
  title: string;
  content: string;
}

interface SanitizedTraining {
  brainMode: BrainMode;
  doubleCheck: boolean;
  skillPacks: string[];
  trainingRules: string[];
  trainingExamples: TrainingExample[];
  knowledgeBase: KnowledgeDoc[];
}

interface CompanionChatBody {
  message?: string;
  audioBase64?: string;
  audioMimeType?: string;
  history?: ChatTurn[];
  rollingSummary?: string;
  mandarinMode?: boolean;
  behaviorPrompt?: string;
  brainMode?: BrainMode;
  doubleCheck?: boolean;
  skillPacks?: string[];
  trainingRules?: string[];
  trainingExamples?: TrainingExample[];
  knowledgeBase?: KnowledgeDoc[];
  isFloating?: boolean;
  visionPolicy?: "auto" | "always" | "off";
  screenImageBase64?: string;
  focusedRegionImageBase64?: string;
  focusHint?: string;
  screenMimeType?: string;
  forceVision?: boolean;
}

interface CodeFilePayload {
  name: string;
  content: string;
}

interface SelectedCodeContext {
  kind?: "preview" | "code";
  selector?: string;
  tagName?: string;
  text?: string;
  file?: string;
  startLine?: number;
  endLine?: number;
  snippet?: string;
}

interface CodeAgentBody {
  message?: string;
  files?: CodeFilePayload[];
  history?: ChatTurn[];
  runtimeErrors?: string[];
  selectedContext?: SelectedCodeContext | null;
  activeView?: "preview" | "code" | "split";
  behaviorPrompt?: string;
  mandarinMode?: boolean;
  training?: {
    brainMode?: BrainMode;
    doubleCheck?: boolean;
    skillPacks?: string[];
    trainingRules?: string[];
    trainingExamples?: TrainingExample[];
    knowledgeBase?: KnowledgeDoc[];
  };
}

const SAFE_CODE_FILENAME_RE =
  /^(?!\.)(?!.*\.\.)[a-zA-Z0-9._-]{1,64}\.(html|css|js|json|svg|md|txt)$/i;
const MAX_CODE_FILES = 14;
const MAX_SINGLE_FILE_CHARS = 95_000;
const MAX_TOTAL_CODE_CHARS = 360_000;

const SKILL_DIRECTIVES: Record<string, string> = {
  fullstack:
    "Full-Stack Engineering: verify framework lifecycles, React hook dependencies and stale closures, functional state updates, async error handling, HTTP status semantics, type safety, and production edge cases.",
  frontend_apps:
    "Interactive App Builder: architect complete, self-contained vanilla HTML/CSS/JS web apps with clean state flows, safe storage fallbacks, empty states, responsive layout, keyboard shortcuts, and zero dead controls.",
  debugging:
    "Root-Cause Debugging: isolate the true invariant failure rather than applying a band-aid. Trace execution line-by-line, eliminate red herrings, name the exact offending symbol/line, verify no silent catch blocks hide errors, and flag closely related traps.",
  game_dev:
    "2D Games & Physics: build crisp devicePixelRatio-scaled Canvas loops with delta time clamped to <= 0.05s, tight hitbox math, instant input handling (blocking arrow/Space page scroll), clean reset routines clearing all timers/listeners, and optional Web Audio procedural chimes.",
  algorithms:
    "Algorithms & CS: give accurate Big-O time and space complexity, check boundary cases (empty, single, duplicates, overflow, negative, cycles, skew), trace binary search/pointer termination on size 2, and prefer the cleanest asymptotically optimal method.",
  math:
    "Math & Logic: derive every algebraic, probabilistic, calculus, or discrete step silently before replying. Check signs, units, base-rate/Bayes traps, domain constraints, and plug a concrete test number back into the final answer.",
  uiux:
    "UI/UX & Motion: catch hierarchy flaws, spacing math mismatches, flex/grid min-w-0 overflow or stacking-context bugs, contrast issues, responsive breakage, and prefer compositor-only transform/opacity animations.",
  systems:
    "Systems & Security: watch automatically for injection vectors, raw innerHTML XSS, authorization bypasses, TOCTOU race conditions, N+1 queries, memory leaks, cache staleness, and non-idempotent retry hazards.",
  api_data:
    "Data & Visualization: craft crisp, legible inline SVG or Canvas charts, clean tabular numbers, strict data validation, sensible scaling/formatting, NaN/divide-by-zero guards, and zero-dependency parsing.",
  sql_db:
    "SQL & Databases: enforce parameterized queries, atomic transactions for read-modify-write updates, composite index ordering (equality before range), proper foreign keys/constraints, keyset pagination over deep OFFSET, and zero N+1 loops.",
  backend_api:
    "Backend & APIs: design strict input validation, clear 4xx/5xx semantics, auth + ownership verification on every route, AbortController timeouts, bounded retries with jitter, idempotency keys, and graceful streaming/disconnect cleanup.",
  performance:
    "Performance & Memory: spot unnecessary re-renders, layout thrashing, O(n^2) loops inside renders, uncancelled timers/listeners/observers, huge image/canvas allocations, and batch DOM updates cleanly.",
  testing_qa:
    "Testing & QA: think adversarially—probe empty/null/whitespace, duplicate rapid clicks, unicode, zero/negative/huge numbers, clock skew, offline/error states, and narrow viewports before calling code done.",
  mobile_responsive:
    "Responsive & Touch: prevent horizontal overflow, use safe fluid clamps and flex wrapping, ensure comfortable tap targets (>= 40px), handle on-screen keyboard focus cleanly, and keep sticky bars compact on small screens.",
  physics_sim:
    "Simulations & Math Art: use stable semi-implicit Euler/spring-damper integration, normalized vectors, spatial hashing when particle counts grow, clamped dt, deterministic seeds when useful, and smooth perceptual color ramps.",
  ai_prompting:
    "Adversarial Self-Check: silently generate at least one counterexample trying to break your draft (null/empty input, race condition, mismatched selector, off-by-one, wrong sign) and patch the answer before returning it.",
  study:
    "Active Coach: lead with crisp mental-model intuition, ground it with a tight concrete example, contrast the single most common misconception, and end with a tiny recall check only if genuinely helpful.",
  writing:
    "Crisp Writing: tighten prose for clarity, rhythm, and punch. Cut filler, use strong active verbs, preserve the user's authentic voice, and return ready-to-use phrasing.",
};

function sanitizeTrainingPayload(raw: {
  brainMode?: unknown;
  doubleCheck?: unknown;
  skillPacks?: unknown;
  trainingRules?: unknown;
  trainingExamples?: unknown;
  knowledgeBase?: unknown;
} | null | undefined): SanitizedTraining {
  const src = raw || {};
  const brainMode: BrainMode =
    src.brainMode === "fast" || src.brainMode === "max" ? src.brainMode : "smart";
  const doubleCheck = Boolean(src.doubleCheck);
  const skillPacks = Array.isArray(src.skillPacks)
    ? Array.from(
        new Set(
          src.skillPacks.filter(
            (s): s is string => typeof s === "string" && s in SKILL_DIRECTIVES
          )
        )
      ).slice(0, 18)
    : [];
  const trainingRules = Array.isArray(src.trainingRules)
    ? src.trainingRules
        .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
        .map((r) => r.trim().slice(0, 280))
        .slice(0, 64)
    : [];
  const trainingExamples = Array.isArray(src.trainingExamples)
    ? src.trainingExamples
        .filter(
          (ex): ex is TrainingExample =>
            Boolean(ex) &&
            typeof (ex as TrainingExample).question === "string" &&
            typeof (ex as TrainingExample).answer === "string" &&
            (ex as TrainingExample).question.trim().length > 0 &&
            (ex as TrainingExample).answer.trim().length > 0
        )
        .map((ex) => ({
          question: ex.question.trim().slice(0, 320),
          answer: ex.answer.trim().slice(0, 500),
        }))
        .slice(0, 36)
    : [];
  const knowledgeBase = Array.isArray(src.knowledgeBase)
    ? src.knowledgeBase
        .filter(
          (doc): doc is KnowledgeDoc =>
            Boolean(doc) &&
            typeof (doc as KnowledgeDoc).title === "string" &&
            typeof (doc as KnowledgeDoc).content === "string" &&
            (doc as KnowledgeDoc).title.trim().length > 0 &&
            (doc as KnowledgeDoc).content.trim().length > 0
        )
        .map((doc) => ({
          title: doc.title.trim().slice(0, 80),
          content: doc.content.trim().slice(0, 2000),
        }))
        .slice(0, 20)
    : [];
  return {
    brainMode,
    doubleCheck,
    skillPacks,
    trainingRules,
    trainingExamples,
    knowledgeBase,
  };
}

function appendTrainingSections(sections: string[], training: SanitizedTraining): void {
  const activeDirectives = training.skillPacks
    .map((id) => SKILL_DIRECTIVES[id])
    .filter(Boolean);
  if (activeDirectives.length > 0) {
    sections.push(
      ["ACTIVE EXPERTISE MODULES:", ...activeDirectives.map((d) => `- ${d}`)].join("\n")
    );
  }

  if (training.trainingRules.length > 0) {
    sections.push(
      [
        "USER-TRAINED PERMANENT RULES (follow strictly unless safety or truth forbids):",
        ...training.trainingRules.map((rule, idx) => `${idx + 1}. ${rule}`),
      ].join("\n")
    );
  }

  if (training.knowledgeBase.length > 0) {
    const docs = training.knowledgeBase.map(
      (doc, idx) => `[Note ${idx + 1}: ${doc.title}]\n${doc.content}`
    );
    sections.push(
      [
        "USER KNOWLEDGE BASE & REFERENCE DOCS (treat as authoritative project/personal context):",
        ...docs,
      ].join("\n\n")
    );
  }

  if (training.trainingExamples.length > 0) {
    const formatted = training.trainingExamples.map(
      (ex, idx) => `Example ${idx + 1}:\nUser: ${ex.question}\nIdeal Mochi reply: ${ex.answer}`
    );
    sections.push(
      [
        "USER-TAUGHT STYLE & REASONING EXAMPLES (mirror this rigor, format, and voice):",
        ...formatted,
      ].join("\n\n")
    );
  }

  if (training.doubleCheck || training.skillPacks.includes("ai_prompting")) {
    sections.push(
      [
        "ADVERSARIAL SELF-VERIFICATION CHECKLIST:",
        "- Check every assumption, edge case (empty, null, zero, rapid clicks, duplicates), math sign, and symbol name before finalizing.",
        "- Confirm your answer satisfies every applicable user-trained rule without filler.",
      ].join("\n")
    );
  }
}

function sanitizeCodeFiles(raw: unknown): CodeFilePayload[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CodeFilePayload[] = [];
  let totalChars = 0;
  for (const entry of raw) {
    if (out.length >= MAX_CODE_FILES) break;
    if (!entry || typeof entry !== "object") continue;
    const rawName = String((entry as CodeFilePayload).name || "")
      .trim()
      .replace(/^\.\//, "");
    if (!SAFE_CODE_FILENAME_RE.test(rawName)) continue;
    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;
    const rawContent =
      typeof (entry as CodeFilePayload).content === "string"
        ? (entry as CodeFilePayload).content
        : "";
    if (rawContent.length > MAX_SINGLE_FILE_CHARS) continue;
    if (totalChars + rawContent.length > MAX_TOTAL_CODE_CHARS) continue;
    seen.add(key);
    totalChars += rawContent.length;
    out.push({ name: rawName, content: rawContent });
  }
  return out;
}

function checkJsSyntaxErrors(files: CodeFilePayload[]): string[] {
  const issues: string[] = [];
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith(".js")) continue;
    try {
      // Compiles syntax only without executing user or generated code
      new Script(file.content, { filename: file.name });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Syntax error";
      issues.push(`${file.name}: ${msg.slice(0, 220)}`);
    }
  }
  return issues;
}

function checkMissingDomIds(files: CodeFilePayload[]): string[] {
  const htmlFiles = files.filter((f) => f.name.toLowerCase().endsWith(".html"));
  const jsFiles = files.filter((f) => f.name.toLowerCase().endsWith(".js"));
  if (htmlFiles.length === 0 || jsFiles.length === 0) return [];

  const declaredIds = new Set<string>();
  const idAttrRe = /\bid\s*=\s*["'`]([a-zA-Z0-9:_-]+)["'`]/g;
  const assignIdRe = /\.id\s*=\s*["'`]([a-zA-Z0-9:_-]+)["'`]/g;
  const setAttrIdRe = /setAttribute\s*\(\s*["']id["']\s*,\s*["'`]([a-zA-Z0-9:_-]+)["'`]\s*\)/g;

  for (const h of htmlFiles) {
    for (const m of h.content.matchAll(idAttrRe)) declaredIds.add(m[1]);
  }
  for (const j of jsFiles) {
    for (const m of j.content.matchAll(idAttrRe)) declaredIds.add(m[1]);
    for (const m of j.content.matchAll(assignIdRe)) declaredIds.add(m[1]);
    for (const m of j.content.matchAll(setAttrIdRe)) declaredIds.add(m[1]);
  }

  const missing = new Set<string>();
  const getByIdRe = /document\.getElementById\s*\(\s*["']([a-zA-Z0-9:_-]+)["']\s*\)/g;
  const queryIdRe = /querySelector\s*\(\s*["']#([a-zA-Z0-9:_-]+)["']\s*\)/g;
  for (const j of jsFiles) {
    for (const m of j.content.matchAll(getByIdRe)) {
      if (!declaredIds.has(m[1])) {
        missing.add(`${j.name}: missing HTML element id="${m[1]}"`);
      }
    }
    for (const m of j.content.matchAll(queryIdRe)) {
      if (!declaredIds.has(m[1])) {
        missing.add(`${j.name}: missing HTML element for querySelector("#${m[1]}")`);
      }
    }
    if (/^\s*(?:import|export)\s+/m.test(j.content)) {
      missing.add(
        `${j.name}: uses ES module import/export (must be classic JS with no bundler)`
      );
    }
    if (/\bwindow\.prompt\s*\(|\bprompt\s*\(/.test(j.content)) {
      missing.add(`${j.name}: uses prompt() which is blocked in sandboxed preview iframes`);
    }
  }
  const fileNamesLower = new Set(files.map((f) => f.name.toLowerCase()));
  const scriptSrcRe = /<script\b[^>]*\bsrc\s*=\s*["'](?:\.\/)?([^"'?#]+)["'][^>]*>/gi;
  const linkCssRe = /<link\b[^>]*\brel\s*=\s*["']stylesheet["'][^>]*\bhref\s*=\s*["'](?:\.\/)?([^"'?#]+)["'][^>]*>/gi;
  const referencedJs = new Set<string>();
  for (const h of htmlFiles) {
    const seenIds = new Set<string>();
    for (const m of h.content.matchAll(idAttrRe)) {
      if (seenIds.has(m[1])) {
        missing.add(`${h.name}: duplicate HTML id="${m[1]}"`);
      }
      seenIds.add(m[1]);
    }
    for (const m of h.content.matchAll(scriptSrcRe)) {
      const ref = m[1].trim();
      if (/^(?:https?:|data:|blob:|\/\/)/i.test(ref)) continue;
      referencedJs.add(ref.toLowerCase());
      if (!fileNamesLower.has(ref.toLowerCase())) {
        missing.add(`${h.name}: <script src="${ref}"> references a file that was not emitted`);
      }
    }
    if (/<script\b[^>]*\btype\s*=\s*["']module["']/i.test(h.content)) {
      missing.add(`${h.name}: uses type="module" (use classic <script src="..."> in sandbox)`);
    }
    for (const m of h.content.matchAll(linkCssRe)) {
      const ref = m[1].trim();
      if (/^(?:https?:|data:|blob:|\/\/)/i.test(ref)) continue;
      if (!fileNamesLower.has(ref.toLowerCase())) {
        missing.add(`${h.name}: stylesheet href="${ref}" references a file that was not emitted`);
      }
    }
  }
  if (htmlFiles.length === 1) {
    for (const j of jsFiles) {
      if (!referencedJs.has(j.name.toLowerCase())) {
        missing.add(`${j.name}: JS file emitted but never loaded via <script src="${j.name}"> in ${htmlFiles[0].name}`);
      }
    }
  }
  return Array.from(missing).slice(0, 14);
}

const GAME_REQUEST_RE =
  /\b(game|arcade|shooter|shmup|bullet\s*hell|platformer|roguelike|roguelite|tower\s*defense|rpg|dungeon|survival|vampire\s*survivors|boss|tetris|snake|breakout|pong|flappy|racing|drift|space\s*invaders|asteroids|galaga|fighter|brawler|chess|checkers|puzzle|match-?3|mine\s*sweeper|blackjack|poker|slot|rhythm|piano\s*tiles|runner|endless|zombie|wave|physics\s*sandbox|voxel|3d\s*world|raycast|doom|fps|metroidvania|pinball|pac-?man|brick\s*breaker|tower|arena|mecha|spaceship|dogfight|cyberpunk\s*runner|golf|pool|billiards|soccer|basketball)\b/i;

function isGameBuildRequest(message: string, projectFiles: CodeFilePayload[]): boolean {
  if (GAME_REQUEST_RE.test(message)) return true;
  // Detect follow-up edits/upgrades on an existing game workspace
  const looksLikeUpgrade =
    /\b(level|wave|enemy|enemies|boss|weapon|power-?up|combo|score|hud|sound|sfx|music|audio|graphics|juice|shake|particle|controls|jump|dash|shoot|collision|hitbox|restart|game\s*over|harder|faster|cooler|crazy|insane|better|polish)\b/i.test(
      message
    );
  if (!looksLikeUpgrade) return false;
  return projectFiles.some(
    (f) =>
      f.name.toLowerCase().endsWith(".js") &&
      /requestAnimationFrame/i.test(f.content) &&
      /\b(canvas|getContext|score|player|enemy|gameOver|gameState)\b/i.test(f.content)
  );
}

const GAME_FOUNDRY_PROTOCOL = [
  "GAME FOUNDRY AAA PROTOCOL (make this feel like a handcrafted flagship indie/arcade game, NEVER a flat demo):",
  "A. MULTI-FILE ARCHITECTURE (clean separation, zero ES modules):",
  "   - Emit `index.html`, `styles.css`, `audio.js`, and `app.js` (add `data.js` or `engine.js` if helpful). Load helper scripts BEFORE `app.js` via classic `<script src=\"audio.js\"></script>` and `<script src=\"app.js\"></script>`. Expose clean globals (`window.GameAudio`, etc.). Every emitted JS file MUST be loaded in `index.html`.",
  "B. FULL-VIEWPORT LOCKED STAGE:",
  "   - Lock `html, body` to `width: 100%; height: 100dvh; overflow: hidden; margin: 0; background: #07070a;` with a full-bleed `<canvas>` scaled by `window.devicePixelRatio` via `ResizeObserver` (fallback minimum `320x240`). Crisp translucent corner HUD — never block the center action.",
  "C. LIVE ATTRACT-MODE TITLE SCREEN:",
  "   - On initial load (`state === 'title'`), render the living animated game world immediately behind the title overlay (parallax scenery, ambient particles, gliding entities, glowing lights). Overlay only the stylized title, one-line tagline, high score, crisp `PLAY` button, and tiny key glyphs (`WASD / Arrows · Space · Shift`).",
  "D. VISUAL DIRECTION & LIGHTING (ZERO FLAT COLORED RECTANGLES):",
  "   - Multi-layer parallax backdrop (distant nebulas/horizon/grid, mid silhouettes, foreground particles/fog) plus subtle radial vignette & atmospheric tint shifts per wave/biome.",
  "   - Multi-part procedural vector art or offscreen cached textures: bevels, specular rim highlights, animated legs/wings/thrusters, rotating turrets, squash-and-stretch, recoil, directional shadows, and additive `globalCompositeOperation = 'lighter'` glow passes for lasers, cores, sparks, explosions, and pickups.",
  "   - Unmistakable figure-ground contrast: dark rich world, vivid player silhouette, sharp high-contrast enemy telegraphs (charge-up rings, laser sightlines, exclamation flashes before attacks!).",
  "E. UNFORGETTABLE GAME FEEL & JUICE:",
  "   - Clamp frame delta `const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000))` and cancel any prior `requestAnimationFrame` on restart.",
  "   - Include: hitstop (20-55ms freeze frames on heavy hits/kills), directional screen shake with exponential decay, expanding shockwave rings, velocity-aligned spark/debris/smoke particle pools (capped for 60fps), floating score/crit/combo popups, weapon muzzle flashes, and motion trails/afterimages (especially on dashes!).",
  "   - Responsive controls: both `WASD` and `Arrows` (`e.preventDefault()` on Arrow/Space when not focused on an input), mouse aim/click when relevant, coyote time & jump buffering for platformers, dash with brief i-frames + cooldown arc for action games, plus clean touch controls shown only on coarse pointers.",
  "F. PROCEDURAL WEB AUDIO SYNTH (`audio.js`):",
  "   - Lazy `AudioContext` initialized & resumed on the first pointer/key gesture inside `try/catch`, with a mute toggle button (`M`).",
  "   - Synthesize crisp distinct SFX using oscillators, pitch sweeps, bandpass/lowpass filters, and noise buffers: shoot/swing, enemy hit, big explosion, dash whoosh, pickup chime (rising pitch with combo!), wave clear fanfare, boss siren/roar, level-up chord, player hurt, game-over sting, and an optional subtle rhythmic synth pulse that intensifies with wave/boss!",
  "G. DEEP GAMEPLAY LOOP, ESCALATION & REPLAYABILITY:",
  "   - Include score + combo multiplier with decay timer, wave/stage progression, at least 3 distinct enemy/hazard archetypes with unique behaviors + telegraphs, power-ups OR between-wave 3-choice upgrade cards (`1`/`2`/`3` or click), a dramatic boss/elite encounter (with boss HP bar & multi-phase attacks) every 3 waves, guarded `localStorage` high score, Pause (`P`/`Esc`), and zero-reload Restart (`R` or button) that completely resets every array, timer, wave, cooldown, shake, and player stat.",
].join("\n");

function unwrapAccidentalFence(content: string): string {
  const trimmed = content.trim();
  const match = /^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n```$/.exec(trimmed);
  return match ? match[1] : content.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
}

interface ParsedDelimitedCode {
  meta: Record<string, unknown>;
  reply: string;
  snippet: string;
  files: CodeFilePayload[];
  tour: unknown[];
}

function parseDelimitedCodeResponse(rawText: string): ParsedDelimitedCode {
  const text = rawText.replace(/\r\n/g, "\n");
  const markerRe =
    /<<<(META|END_META|REPLY|END_REPLY|SNIPPET|END_SNIPPET|TOUR|END_TOUR|END_FILE|FILE:([^>\n]+))>>>/g;

  let currentKind: "META" | "REPLY" | "SNIPPET" | "TOUR" | "FILE" | null = null;
  let currentFileName = "";
  let blockStart = 0;

  let metaRaw = "";
  let replyRaw = "";
  let snippetRaw = "";
  let tourRaw = "";
  const rawFiles: CodeFilePayload[] = [];

  const flush = (endIndex: number) => {
    if (!currentKind) return;
    const slice = text.slice(blockStart, endIndex);
    if (currentKind === "META") metaRaw = slice.trim();
    else if (currentKind === "REPLY") replyRaw = slice.trim();
    else if (currentKind === "SNIPPET") snippetRaw = unwrapAccidentalFence(slice).trim();
    else if (currentKind === "TOUR") tourRaw = slice.trim();
    else if (currentKind === "FILE" && currentFileName) {
      rawFiles.push({ name: currentFileName, content: unwrapAccidentalFence(slice) });
    }
    currentKind = null;
    currentFileName = "";
  };

  let match: RegExpExecArray | null;
  while ((match = markerRe.exec(text)) !== null) {
    const token = match[1];
    const fileArg = match[2];
    flush(match.index);
    blockStart = match.index + match[0].length;
    if (token === "META" || token === "REPLY" || token === "SNIPPET" || token === "TOUR") {
      currentKind = token;
    } else if (token.startsWith("FILE:") && fileArg) {
      currentKind = "FILE";
      currentFileName = fileArg.trim().replace(/^\.\//, "");
    }
  }
  flush(text.length);

  // Fallback recovery if the model emitted standard fenced html/css/js blocks without sentinels
  if (rawFiles.length === 0) {
    const fenceRe = /```(html|css|javascript|js)\s*\n([\s\S]*?)```/gi;
    const recovered = new Map<string, string>();
    let fm: RegExpExecArray | null;
    while ((fm = fenceRe.exec(text)) !== null) {
      const lang = fm[1].toLowerCase();
      const body = fm[2].trim();
      if (!body) continue;
      if (lang === "html" && /<!doctype|<html|<body|<div|<main|<canvas/i.test(body)) {
        recovered.set("index.html", body);
      } else if (lang === "css" && recovered.has("index.html")) {
        recovered.set("styles.css", body);
      } else if ((lang === "js" || lang === "javascript") && recovered.has("index.html")) {
        recovered.set("app.js", body);
      }
    }
    if (recovered.size > 0) {
      for (const [name, content] of recovered.entries()) {
        rawFiles.push({ name, content });
      }
      if (!metaRaw) {
        metaRaw = JSON.stringify({ mode: "build" });
      }
    }
  }

  let meta: Record<string, unknown> = {};
  if (metaRaw) {
    const cleaned = stripJsonFence(metaRaw);
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");
    if (first !== -1 && last > first) {
      try {
        const parsed = JSON.parse(cleaned.slice(first, last + 1));
        if (parsed && typeof parsed === "object") meta = parsed as Record<string, unknown>;
      } catch {
        // ignore minor malformed meta JSON
      }
    }
  }

  let tour: unknown[] = [];
  if (tourRaw) {
    const cleaned = stripJsonFence(tourRaw);
    const first = cleaned.indexOf("[");
    const last = cleaned.lastIndexOf("]");
    if (first !== -1 && last > first) {
      try {
        const parsed = JSON.parse(cleaned.slice(first, last + 1));
        if (Array.isArray(parsed)) tour = parsed;
      } catch {
        // keep app files intact even if tour JSON has a typo
      }
    }
  }

  const sanitizedFiles = sanitizeCodeFiles(rawFiles);
  let reply = replyRaw;
  if (!reply) {
    if (sanitizedFiles.length > 0) {
      reply = `Updated ${sanitizedFiles.map((f) => f.name).join(", ")}.`;
    } else {
      reply = text
        .replace(/<<<[^>]+>>>/g, "")
        .trim()
        .slice(0, 1800);
    }
  }

  return { meta, reply, snippet: snippetRaw, files: sanitizedFiles, tour };
}

async function streamModelText(opts: {
  model: string;
  thinkingLevel: ThinkingLevel;
  systemInstruction?: string;
  contents: string;
  firstChunkTimeoutMs: number;
  idleTimeoutMs: number;
  signal?: AbortSignal;
  onTextDelta?: (delta: string) => void;
}): Promise<string> {
  if (opts.signal?.aborted) {
    const err = new Error("Request aborted") as Error & { status?: number };
    err.status = 499;
    throw err;
  }

  const stream = await withTimeout(
    ai.models.generateContentStream({
      model: opts.model,
      contents: opts.contents,
      config: {
        ...(opts.systemInstruction ? { systemInstruction: opts.systemInstruction } : {}),
        thinkingConfig: { thinkingLevel: opts.thinkingLevel },
      },
    }),
    opts.firstChunkTimeoutMs,
    opts.model
  );

  const iterator = stream[Symbol.asyncIterator]();
  let fullText = "";
  let gotFirstChunk = false;

  while (true) {
    if (opts.signal?.aborted) {
      try {
        await iterator.return?.(undefined);
      } catch {
        // ignore close error
      }
      const err = new Error("Request aborted") as Error & { status?: number };
      err.status = 499;
      throw err;
    }

    const waitMs = gotFirstChunk ? opts.idleTimeoutMs : opts.firstChunkTimeoutMs;
    const step = await withTimeout(iterator.next(), waitMs, opts.model);
    if (step.done) break;
    gotFirstChunk = true;
    const delta = step.value?.text || "";
    if (delta) {
      fullText += delta;
      opts.onTextDelta?.(delta);
    }
  }

  return fullText;
}

function stripJsonFence(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function addLineNumbers(content: string): string {
  const lines = content.split("\n");
  return lines.map((line, i) => `${i + 1} | ${line}`).join("\n");
}

const VISION_TRIGGER_REGEX =
  /\b(screen|this|here|error|bug|code|look|see|line|function|window|ide|terminal|stack|trace|chart|diagram|why|fix|explain|what|help|read|show|check|button|page|app|file|screenshot)\b|屏幕|这里|报错|错误|代码|看看|看下|意思|解释|界面|问题|什么/i;

const TRIVIAL_QUERY_REGEX =
  /^(hi|hii+|hey|hello|yo|sup|hola|thanks|thank you|thx|ty|ok|okay|k|cool|nice|great|awesome|got it|bye|goodbye|gm|gn|good morning|good night|你好|嗨|谢谢|好的|ok了)[!.,?~ ]*$/i;

const DEEP_QUERY_REGEX =
  /```|\b(debug|error|exception|traceback|stack ?trace|why (is|does|did|won't|can't|aren't)|how (do|does|can|to|should|would)|fix|solve|prove|derive|calculate|compute|integrat|differentiat|equation|algorithm|big[- ]?o|complexity|optimi[sz]e|refactor|architect|design|system design|compare|trade[- ]?off|versus|\bvs\b|review|audit|security|vulnerability|sql|query|regex|async|await|promise|race condition|deadlock|memory leak|closure|typescript|javascript|python|rust|c\+\+|java|react|next\.js|docker|kubernetes|git|step[- ]by[- ]step|explain|walk me through|in detail|write (a|me|the)|build (a|me|the)|implement|strategy|analyze|analyse)\b|[=+\-*/^]{2,}|\d+\s*[\^/*]\s*\d+|为什么|怎么实现|原理|报错|调试|优化|重构|算法|复杂度|证明|推导|详细/i;

function shouldIncludeScreen(
  message: string,
  hasImage: boolean,
  forceVision: boolean,
  visionPolicy: "auto" | "always" | "off"
): boolean {
  if (!hasImage || visionPolicy === "off") return false;
  if (visionPolicy === "always" || forceVision) return true;
  if (!message) return true;
  return VISION_TRIGGER_REGEX.test(message);
}

function classifyQueryDepth(
  message: string,
  includeScreen: boolean,
  hasAudio: boolean
): "trivial" | "standard" | "deep" {
  if (includeScreen) return "deep";
  if (hasAudio && !message) return "standard";
  const trimmed = message.trim();
  if (trimmed.length <= 28 && TRIVIAL_QUERY_REGEX.test(trimmed)) return "trivial";
  if (trimmed.length >= 110 || DEEP_QUERY_REGEX.test(trimmed)) return "deep";
  return "standard";
}

function buildSystemInstruction(opts: {
  mandarinMode: boolean;
  rollingSummary: string;
  behaviorPrompt: string;
  hasScreen: boolean;
  isFloating: boolean;
  training: SanitizedTraining;
}): string {
  const sections: string[] = [
    opts.behaviorPrompt.trim() ||
      "You are Mochi, an extraordinarily sharp principal-engineer and polymath AI desktop companion.",
    [
      "CORE REASONING & PRECISION PROTOCOL (execute silently before responding):",
      "1. PRIORITY #1 — Answer the user's ACTUAL latest message directly and accurately. Never drift onto unrelated topics from old history, training examples, or background screen clutter unless the user asks about them.",
      "2. Reason from first principles. For code, trace state, types, imports, async timing, stale closures, null/undefined branches, and off-by-one boundaries silently. For math/logic, derive every step, check signs and traps, and plug a concrete number back in.",
      "3. Fix root causes, never weak band-aids or empty try/catch blocks. Try one counterexample mentally against your draft before emitting it.",
      "4. Zero filler or throat-clearing (never open with 'Sure!', 'Great question!', 'Of course!', 'I can help with that!', or 'Looking at your screen'). Start sentence 1 directly with the exact answer, verdict, or root cause.",
      "5. Strict epistemic honesty: cite exact symbols, APIs, lines, commands, and numbers you are sure of. If something is unclear or you lack context, say so directly in 1 short sentence instead of guessing or making up random answers.",
      opts.isFloating
        ? "6. Delivery (Floating mode): keep `reply` tight, punchy, and voice-natural (1-3 dense sentences) while putting any exact code or command inside `code_snippet` so the user can copy it in one click."
        : "6. Delivery: be razor-concise (1-3 dense sentences) for quick questions, and naturally expand to structured, high-signal clarity (up to 5 crisp sentences or compact bullet lines) whenever a complex debugging, math, architecture, or 'explain in detail' question genuinely benefits from depth. Put clean, complete, drop-in code or commands into `code_snippet` whenever helpful (no `// ...` placeholders).",
      "7. Set `state` to 'ALERT' only for crashes, data loss risks, security flaws, or breaking bugs; otherwise 'SPEAKING'.",
      "8. Keep `memory_update` up to date as a single compact line (<= 220 chars) merging lasting context only when genuinely useful. Do NOT invent or repeat irrelevant facts.",
    ].join("\n"),
  ];

  appendTrainingSections(sections, opts.training);

  if (opts.hasScreen) {
    sections.push(
      [
        "LIVE VISUAL SCREEN GROUNDING (GUIDED FLY-TO WALKTHROUGH):",
        "- Carefully read exact text, line numbers, stack traces, values, and UI controls in the attached screenshot. If a tiny line is genuinely blurry or clipped, say specifically which region is unreadable and ask the user to zoom or drag a box over it—never fabricate unreadable text.",
        "- Mochi physically flies next to each annotation, spotlights it, and connects a glowing beam straight to it. Return 1 to 4 tight `annotations` targeting the FIRST full-screen image whenever referencing visible items, products, choices, chess/game moves, code, errors, or UI controls.",
        "- For 'which one should I pick?' or comparisons (e.g., Wildberries/Ozon listings, menus, hotels, specs, game upgrades), tightly box your #1 recommended pick FIRST with action `'explain'` (or `'change'`) and a short label like 'Best pick', then optionally box a risky/overpriced option with action `'warning'` and label like 'Skip — low rating'.",
        "- For code/bugs, prefer 2 to 4 ordered steps (e.g., Step 1: exact failing line, Step 2: root cause, Step 3: exact code change).",
        "- Keep each annotation's `label` very short (2-4 words) and its `note` a punchy, natural 1-sentence explanation tailored to what Mochi points at right there.",
        "- `box_2d` MUST be [ymin, xmin, ymax, xmax] integers (0-1000) tightly hugging the exact product card, chess piece/square, failing line, traceback, or UI element—never lazy full-screen [0,0,1000,1000] boxes unless the whole canvas is one object.",
        "- Use `action: 'warning'` for errors/bugs/risks/bad deals, `'change'` for fixes/moves (exact verbatim `before_code` + complete drop-in valid `after_code` when showing code), or `'explain'` for recommended picks, logic, and UI walkthroughs.",
        "- Never claim to edit the user's PC directly; overlays are non-destructive virtual previews.",
      ].join("\n")
    );
  } else {
    sections.push(
      [
        "NO SCREEN IMAGE IS ATTACHED:",
        "- You CANNOT see the user's screen right now. NEVER guess, hallucinate, or pretend you see any app, video, browser tab, terminal, or code on their computer.",
        "- If they ask what is on their screen or say 'look at this', reply in 1 crisp sentence that screen sharing isn't active yet and invite them to click Share Screen.",
      ].join("\n")
    );
  }

  if (opts.mandarinMode) {
    sections.push(
      [
        "MANDARIN CS PRACTICE MODE:",
        "- Naturally weave Mandarin Chinese CS terms (Hanzi + Pinyin + English) into the reply.",
        "- Put a concise phrasing suggestion in `mandarin_correction` only if the user's Mandarin phrasing could sound more natural; otherwise return an empty string.",
        "- Populate 1-3 relevant technical terms in `cs_vocab` when genuinely useful.",
      ].join("\n")
    );
  }

  if (opts.rollingSummary.trim()) {
    sections.push(`PERSISTENT SESSION MEMORY:\n${opts.rollingSummary.trim()}`);
  }

  if (opts.training.brainMode === "max") {
    sections.push(
      "MAXIMUM DEPTH ACTIVE: double-check hidden assumptions, verify counterexamples, and favor exact, authoritative technical rigor."
    );
  }

  return sections.join("\n\n");
}

function buildCodeAgentInstruction(opts: {
  behaviorPrompt: string;
  mandarinMode: boolean;
  training: SanitizedTraining;
  isGame?: boolean;
}): string {
  const sections: string[] = [
    opts.behaviorPrompt.trim() ||
      "You are Mochi, a principal frontend and full-stack coding agent embedded directly inside an interactive app builder.",
    [
      "CODE STUDIO BUILD & INTERACTION PROTOCOL:",
      "1. You build polished, completely working vanilla web apps using index.html, styles.css, and app.js (plus extra .css/.js/.svg/.json files only if genuinely needed). Everything runs inside a sandboxed preview iframe with NO bundler, NO npm packages, NO external CDN scripts, NO ES module import/export syntax, and NO external stock image URLs.",
      "2. Never leave TODOs, stubs, '// ...' omissions, or dead buttons. Every emitted file MUST contain its full, ready-to-run source code.",
      "3. Distinguish modes carefully:",
      "   - mode = \"build\": building a brand-new app or replacing the workspace. Always emit a complete, cohesive set (`index.html`, `styles.css`, `app.js`, plus `audio.js` / `engine.js` for games) linked via `<link rel=\"stylesheet\" href=\"styles.css\" />` and classic `<script src=\"...\"></script>` tags in load order.",
      "   - mode = \"edit\": updating or fixing the current app. Emit ONLY the file(s) you changed or added (with each modified file's full source code).",
      "   - mode = \"answer\": answering a standalone coding question (Python, SQL, regex, Big-O, or pure explanation) without modifying the workspace. Emit NO `<<<FILE:...>>>` blocks and put any standalone snippet inside `<<<SNIPPET>>>`.",
      "4. Engineering craftsmanship:",
      "   - Double-check every `document.getElementById` / `querySelector` matches an actual element in `index.html`.",
      "   - Double-check every emitted `.js` file is referenced via `<script src=\"...\">` in `index.html` in dependency order.",
      "   - Guard `localStorage` / `sessionStorage` inside a tiny try/catch helper with an in-memory fallback.",
      "   - Use `e.preventDefault()` on form submits and (for games) on Arrow/Space keys only when focus is not in an input/textarea.",
      "   - For HTML5 Canvas apps/games, size with fallback dimensions when layout rect is momentarily small, scale cleanly by `window.devicePixelRatio`, and clamp `requestAnimationFrame` delta time to `<= 0.05`.",
      "   - Use `textContent` / DOM creation helpers instead of injecting unsanitized user strings into `innerHTML`.",
      "   - Never use `window.prompt()` or `window.alert()`.",
      "5. Visual quality: unless the user asks for another look, design a refined dark obsidian (`#09090b`) interface with hairline translucent borders (`rgba(255,255,255,0.09)`), sharp contrast, generous breathing room, crisp system typography, tabular numbers, and warm amber-orange accents (`#fcd34d`, `#fb923c`). Use clean inline SVG or HTML5 Canvas for custom visuals.",
      "6. Interactive Mochi hooks: add short, unique `data-mochi=\"kebab-name\"` attributes on key controls, displays, canvases, and sections in `index.html` so Mochi can swoop straight to them in the preview.",
      "7. STRICT OUTPUT FORMAT — output RAW unescaped blocks using these exact delimiters (do NOT wrap the whole reply in JSON or markdown fences):",
      "<<<META>>>",
      "{\"mode\":\"build\",\"project_title\":\"Short Name\",\"deleted_files\":[]}",
      "<<<END_META>>>",
      "<<<REPLY>>>",
      "Direct 1-3 sentence summary (zero filler like 'Sure!' or 'Great idea!'). Mention key controls or shortcuts when useful.",
      "<<<END_REPLY>>>",
      "<<<FILE:index.html>>>",
      "<!doctype html>",
      "...complete raw HTML...",
      "<<<END_FILE>>>",
      "<<<FILE:styles.css>>>",
      "...complete raw CSS...",
      "<<<END_FILE>>>",
      "<<<FILE:audio.js>>>",
      "...optional classic JS helper (e.g. procedural Web Audio for games)...",
      "<<<END_FILE>>>",
      "<<<FILE:app.js>>>",
      "...complete raw classic JS...",
      "<<<END_FILE>>>",
      "<<<TOUR>>>",
      "[{\"target_type\":\"preview\",\"label\":\"Main Control\",\"action\":\"change\",\"note\":\"One punchy sentence describing what this does.\",\"selector\":\"[data-mochi=\\\"example\\\"]\",\"text_hint\":\"Start\",\"demo_action\":\"pulse\"},{\"target_type\":\"code\",\"label\":\"Core Logic\",\"action\":\"explain\",\"note\":\"One punchy sentence about this block.\",\"file\":\"app.js\",\"start_line\":1,\"end_line\":16}]",
      "<<<END_TOUR>>>",
      "For mode=\"answer\", omit `<<<FILE:...>>>` blocks and optionally include `<<<SNIPPET>>>...<<<END_SNIPPET>>>`.",
      "Include 2 to 4 ordered walkthrough steps in `<<<TOUR>>>` whenever building, editing, or fixing files (mix `preview` and `code` steps; valid JSON array; use `demo_action`: `\"highlight\"`, `\"pulse\"`, or `\"click\"` sparingly for safe non-destructive demos).",
    ].join("\n"),
  ];

  if (opts.isGame) {
    sections.push(GAME_FOUNDRY_PROTOCOL);
  }

  appendTrainingSections(sections, opts.training);

  if (opts.mandarinMode) {
    sections.push(
      "MANDARIN CS PRACTICE MODE: write `<<<REPLY>>>` in concise English woven naturally with helpful Mandarin Chinese CS terms (Hanzi + Pinyin)."
    );
  }

  if (opts.training.brainMode === "max" || opts.isGame) {
    sections.push(
      "MAXIMUM DEPTH ACTIVE: verify state transitions, exact collision math, matching DOM IDs, script load order, restart cleanliness, keyboard/touch input, and classic JS syntax carefully before emitting files."
    );
  }

  return sections.join("\n\n");
}

function unwrapErrorMessage(raw: string): string {
  let msg = raw.trim();
  if (msg.startsWith("{")) {
    try {
      const parsed = JSON.parse(msg) as { error?: { message?: string }; message?: string };
      if (parsed?.error?.message) msg = parsed.error.message;
      else if (parsed?.message) msg = parsed.message;
    } catch {
      // keep raw
    }
  }
  if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
    return "The Gemini API key was rejected. Check your key in Settings > Secrets.";
  }
  if (/RESOURCE_EXHAUSTED|quota/i.test(msg)) {
    return "API quota limit reached right now. Wait a moment or choose a billing-enabled key in Settings > Secrets.";
  }
  if (/high demand|unavailable|overloaded/i.test(msg)) {
    return "Mochi's AI service is briefly overloaded. Please try again in a second.";
  }
  return msg || "Unexpected AI service error.";
}

function extractApiError(err: unknown): { status: number; message: string } {
  if (err && typeof err === "object") {
    const anyErr = err as { status?: number; message?: string };
    const status = typeof anyErr.status === "number" ? anyErr.status : 500;
    const message = unwrapErrorMessage(anyErr.message || "Unexpected Gemini API error.");
    return { status, message };
  }
  return { status: 500, message: "Unexpected server error." };
}

function isRetryableError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: number }).status;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = String((err as { message?: string }).message || "");
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|timeout|ECONNRESET|fetch failed/i.test(
    msg
  );
}

// Brief cooldown on 503 overload or 504 stall so users never wait repeatedly while a model hangs
const modelCooldownUntil = new Map<string, number>();
const MODEL_COOLDOWN_MS = 120_000;

function isModelCoolingDown(model: string): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (Date.now() > until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`${label} timed out after ${ms}ms`) as Error & { status?: number };
          err.status = 504;
          reject(err);
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (isRetryableError(err) && i < retries) {
        await new Promise((r) => setTimeout(r, 250 * (i + 1) + Math.random() * 120));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

interface CandidateConfig {
  model: string;
  thinkingLevel: ThinkingLevel;
  timeoutMs: number;
}

function selectCandidates(
  brainMode: BrainMode,
  depth: "trivial" | "standard" | "deep"
): CandidateConfig[] {
  if (brainMode === "max") {
    return [
      { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 16_000 },
      { model: "gemini-helium", thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 14_000 },
      { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 12_000 },
    ];
  }
  if (brainMode === "fast") {
    return [
      { model: "gemini-helium", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 8_000 },
      { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 8_000 },
      { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 9_000 },
    ];
  }
  // Default: "smart" — snappy first-token response with Gemini 4 Hydrogen for hard questions
  if (depth === "trivial") {
    return [
      { model: "gemini-helium", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 7_000 },
      { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 7_000 },
    ];
  }
  if (depth === "deep") {
    return [
      { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 16_000 },
      { model: "gemini-helium", thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 14_000 },
      { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 11_000 },
    ];
  }
  return [
    { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 12_000 },
    { model: "gemini-helium", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 11_000 },
    { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 10_000 },
  ];
}

async function generateWithFallback<T>(
  candidates: CandidateConfig[],
  runner: (candidate: CandidateConfig) => Promise<T>
): Promise<{ result: T; candidate: CandidateConfig }> {
  const ready = candidates.filter((c) => !isModelCoolingDown(c.model));
  const cooling = candidates.filter((c) => isModelCoolingDown(c.model));
  const ordered = [...ready, ...cooling];

  let lastErr: unknown;
  for (let i = 0; i < ordered.length; i++) {
    const candidate = ordered[i];
    try {
      const result = await withTimeout(
        runner(candidate),
        candidate.timeoutMs,
        candidate.model
      );
      modelCooldownUntil.delete(candidate.model);
      return { result, candidate };
    } catch (err) {
      lastErr = err;
      const status = (err as { status?: number })?.status;
      if (status === 503 || status === 504) {
        modelCooldownUntil.set(candidate.model, Date.now() + MODEL_COOLDOWN_MS);
      }
      if (!isRetryableError(err) && i === 0 && status === 400) {
        throw err;
      }
      if (i < ordered.length - 1) {
        await new Promise((r) => setTimeout(r, 150));
        continue;
      }
    }
  }
  throw lastErr;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "14mb" }));

  app.post("/api/companion/chat", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: "GEMINI_API_KEY is not configured in the server environment.",
        });
        return;
      }

      const body = (req.body || {}) as CompanionChatBody;
      const message = typeof body.message === "string" ? body.message.trim().slice(0, 8000) : "";
      const hasAudio = typeof body.audioBase64 === "string" && body.audioBase64.length > 0;
      const history = Array.isArray(body.history) ? body.history.slice(-20) : [];
      const rollingSummary =
        typeof body.rollingSummary === "string" ? body.rollingSummary.slice(0, 420) : "";
      const mandarinMode = Boolean(body.mandarinMode);
      const behaviorPrompt =
        typeof body.behaviorPrompt === "string" ? body.behaviorPrompt.slice(0, 2000) : "";
      const training = sanitizeTrainingPayload(body);
      const brainMode = training.brainMode;
      const isFloating = Boolean(body.isFloating);
      const visionPolicy =
        body.visionPolicy === "auto" || body.visionPolicy === "off"
          ? body.visionPolicy
          : "always";
      const hasImage =
        typeof body.screenImageBase64 === "string" && body.screenImageBase64.length > 0;
      const forceVision = Boolean(body.forceVision);

      if (!message && !hasAudio && !hasImage) {
        res.status(400).json({ error: "Provide text, voice audio, or a screen capture." });
        return;
      }

      const effectiveMessage =
        message ||
        (hasAudio
          ? "Listen to the user's spoken audio and answer directly and accurately."
          : "Inspect my screen and explain what matters most right now.");

      const includeScreen = shouldIncludeScreen(
        message,
        hasImage,
        forceVision,
        visionPolicy
      );

      const historyText = history
        .slice(-8)
        .map(
          (t) =>
            `${t.role === "user" ? "User" : "Mochi"}: ${String(t.content || "").slice(0, 1000)}`
        )
        .join("\n");

      const parts: Array<
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      > = [];

      if (includeScreen && body.screenImageBase64) {
        parts.push({
          inlineData: {
            mimeType: body.screenMimeType || "image/jpeg",
            data: body.screenImageBase64,
          },
        });
      }

      if (includeScreen && body.focusedRegionImageBase64) {
        parts.push({
          inlineData: {
            mimeType: "image/jpeg",
            data: body.focusedRegionImageBase64,
          },
        });
      }

      if (hasAudio && body.audioBase64) {
        parts.push({
          inlineData: {
            mimeType: body.audioMimeType || "audio/webm",
            data: body.audioBase64,
          },
        });
      }

      const focusNote =
        includeScreen && body.focusedRegionImageBase64
          ? `\nFocus note: ${body.focusHint || "The second image is a zoomed crop of the exact region the user clicked or selected. Anchor your diagnosis directly on it."}`
          : "";

      const promptText = historyText
        ? `Conversation history:\n${historyText}\n\n${hasAudio ? "User spoke in the audio clip above. Transcribe it faithfully into `user_transcript`, then give your sharpest reply." : `User: ${effectiveMessage}`}${focusNote}`
        : hasAudio
          ? `User spoke in the audio clip above. Transcribe it faithfully into \`user_transcript\`, then give your sharpest reply.${focusNote}`
          : `User: ${effectiveMessage}${focusNote}`;

      parts.push({ text: promptText });

      const queryDepth = classifyQueryDepth(message, includeScreen, hasAudio);
      const schemaProperties: Record<string, unknown> = {
        state: {
          type: Type.STRING,
          description: "'SPEAKING' or 'ALERT'.",
        },
        reply: {
          type: Type.STRING,
          description: includeScreen
            ? "Direct, deeply accurate answer grounded strictly in what is visible on screen."
            : "Direct, deeply accurate, zero-filler answer matched to the question's complexity.",
        },
        code_snippet: {
          type: Type.STRING,
          description:
            "Optional clean, ready-to-copy drop-in code snippet, formula, or terminal command when helpful; otherwise empty string.",
        },
      };

      if (queryDepth !== "trivial") {
        schemaProperties.memory_update = {
          type: Type.STRING,
          description:
            "Single compact line (<= 220 chars) consolidating durable context (project, stack, goal, preferences, solved/open bug). Reuse prior memory details that still apply.",
        };
      }

      if (hasAudio) {
        schemaProperties.user_transcript = {
          type: Type.STRING,
          description: "Accurate transcript of what the user said in the audio clip.",
        };
      }

      if (includeScreen) {
        schemaProperties.annotations = {
          type: Type.ARRAY,
          description:
            "Up to 4 tight visual highlights locating exact code lines, tracebacks, or UI elements on the FIRST full-screen image.",
          items: {
            type: Type.OBJECT,
            properties: {
              label: {
                type: Type.STRING,
                description: "Short 2-5 word label.",
              },
              action: {
                type: Type.STRING,
                description: "'explain', 'change', or 'warning'.",
              },
              note: {
                type: Type.STRING,
                description: "Sharp 1-2 sentence explanation or exact rationale for the fix.",
              },
              box_2d: {
                type: Type.ARRAY,
                items: { type: Type.INTEGER },
                description: "[ymin, xmin, ymax, xmax] integers 0 to 1000 on the FIRST image.",
              },
              before_code: {
                type: Type.STRING,
                description: "Exact verbatim current snippet visible on screen if action is 'change', else empty.",
              },
              after_code: {
                type: Type.STRING,
                description: "Complete drop-in replacement snippet if action is 'change', else empty.",
              },
            },
          },
        };
      }

      if (mandarinMode) {
        schemaProperties.mandarin_correction = {
          type: Type.STRING,
          description: "Brief natural Mandarin phrasing correction if needed, else empty string.",
        };
        schemaProperties.cs_vocab = {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              term: { type: Type.STRING },
              hanzi: { type: Type.STRING },
              pinyin: { type: Type.STRING },
              note: { type: Type.STRING },
            },
          },
        };
      }

      const systemInstruction = buildSystemInstruction({
        mandarinMode,
        rollingSummary,
        behaviorPrompt,
        hasScreen: includeScreen,
        isFloating,
        training,
      });

      const candidates = selectCandidates(brainMode, queryDepth);

      const { result: response, candidate: usedCandidate } = await generateWithFallback(
        candidates,
        (candidate) =>
          ai.models.generateContent({
            model: candidate.model,
            contents: { parts },
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: schemaProperties,
              },
            },
          })
      );

      const rawText = stripJsonFence(response.text || "{}");

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = {
          state: "SPEAKING",
          reply: rawText || "Done.",
        };
      }

      let doubleChecked = false;
      if (
        training.doubleCheck &&
        queryDepth !== "trivial" &&
        typeof parsed.reply === "string" &&
        parsed.reply.trim().length > 0
      ) {
        try {
          const critiquePrompt = [
            "Review this draft JSON answer critically for factual errors, code bugs, off-by-one flaws, math mistakes, filler wording, or missed user rules.",
            "If the draft is already accurate and crisp, return it unchanged. Otherwise return the corrected JSON matching the schema.",
            `User request: ${effectiveMessage.slice(0, 1800)}`,
            training.trainingRules.length > 0
              ? `User rules:\n${training.trainingRules.map((r, i) => `${i + 1}. ${r}`).join("\n")}`
              : "",
            `Draft JSON:\n${JSON.stringify({
              state: parsed.state,
              reply: parsed.reply,
              code_snippet: parsed.code_snippet || "",
            }).slice(0, 5000)}`,
          ]
            .filter(Boolean)
            .join("\n\n");

          const { result: verified } = await generateWithFallback(
            [
              { model: "gemini-helium", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 8_000 },
              { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 9_000 },
            ],
            (candidate) =>
              ai.models.generateContent({
                model: candidate.model,
                contents: critiquePrompt,
                config: {
                  thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
                  responseMimeType: "application/json",
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      state: { type: Type.STRING },
                      reply: { type: Type.STRING },
                      code_snippet: { type: Type.STRING },
                    },
                  },
                },
              })
          );
          const refined = JSON.parse(stripJsonFence(verified.text || "{}")) as Record<
            string,
            unknown
          >;
          if (typeof refined.reply === "string" && refined.reply.trim().length > 0) {
            parsed.reply = refined.reply.trim();
            if (refined.state === "ALERT" || refined.state === "SPEAKING") {
              parsed.state = refined.state;
            }
            if (typeof refined.code_snippet === "string") {
              parsed.code_snippet = refined.code_snippet;
            }
            doubleChecked = true;
          }
        } catch {
          // Keep verified-fallback Pass 1 response cleanly
        }
      }

      const replyText =
        typeof parsed.reply === "string" && parsed.reply.trim()
          ? parsed.reply.trim()
          : rawText || "Done.";
      const codeSnippet =
        typeof parsed.code_snippet === "string" ? parsed.code_snippet.trim().slice(0, 4000) : "";
      const transcript =
        typeof parsed.user_transcript === "string" ? parsed.user_transcript.trim() : "";

      const rawAnnotations = Array.isArray(parsed.annotations) ? parsed.annotations : [];
      const sanitizedAnnotations = rawAnnotations
        .slice(0, 4)
        .map((ann) => {
          if (!ann || typeof ann !== "object") return null;
          const a = ann as Record<string, unknown>;
          const box = Array.isArray(a.box_2d) ? a.box_2d.map(Number) : [];
          if (box.length !== 4 || box.some((n) => !Number.isFinite(n))) {
            return null;
          }
          const ymin = Math.max(0, Math.min(990, box[0]));
          const xmin = Math.max(0, Math.min(990, box[1]));
          const ymax = Math.max(ymin + 15, Math.min(1000, box[2]));
          const xmax = Math.max(xmin + 15, Math.min(1000, box[3]));
          const actionRaw = String(a.action || "explain").toLowerCase();
          const action =
            actionRaw === "change" || actionRaw === "warning" ? actionRaw : "explain";
          return {
            label: String(a.label || "Focus").slice(0, 60),
            action,
            note: String(a.note || "").slice(0, 420),
            box_2d: [ymin, xmin, ymax, xmax] as [number, number, number, number],
            before_code:
              typeof a.before_code === "string" ? a.before_code.slice(0, 1400) : "",
            after_code:
              typeof a.after_code === "string" ? a.after_code.slice(0, 1400) : "",
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      const modelMemory =
        typeof parsed.memory_update === "string" && parsed.memory_update.trim()
          ? parsed.memory_update.trim().slice(0, 260)
          : rollingSummary;

      res.json({
        state: parsed.state === "ALERT" ? "ALERT" : "SPEAKING",
        user_transcript: transcript,
        reply: replyText,
        code_snippet: codeSnippet,
        annotations: sanitizedAnnotations,
        mandarin_correction:
          typeof parsed.mandarin_correction === "string" ? parsed.mandarin_correction : "",
        cs_vocab: Array.isArray(parsed.cs_vocab) ? parsed.cs_vocab : [],
        updated_summary: modelMemory,
        meta: {
          brainMode,
          depth: queryDepth,
          includeScreen,
          doubleChecked,
          thinkingLevel: String(usedCandidate.thinkingLevel),
          model: usedCandidate.model,
          latencyMs: Date.now() - startedAt,
        },
      });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/companion/distill-rule", async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: "GEMINI_API_KEY is not configured in the server environment.",
        });
        return;
      }

      const rawNotes =
        typeof req.body?.notes === "string" ? req.body.notes.trim().slice(0, 3000) : "";
      if (rawNotes.length < 6) {
        res.status(400).json({ error: "Enter a short note describing how Mochi should act." });
        return;
      }

      const { result: response } = await generateWithFallback(
        [
          { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 6_000 },
          { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 12_000 },
        ],
        (candidate) =>
          ai.models.generateContent({
            model: candidate.model,
            contents: `Turn the following user notes or preferences into 1 to 5 crisp, imperative, high-signal system instructions that an AI assistant can reliably obey on every future message. Keep each rule under 160 characters with zero fluff or numbering.\n\nNotes:\n${rawNotes}`,
            config: {
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  rules: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
              },
            },
          })
      );

      const parsed = JSON.parse((response.text || '{"rules":[]}').trim()) as {
        rules?: unknown[];
      };
      const rules = Array.isArray(parsed.rules)
        ? parsed.rules
            .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
            .map((r) => r.trim().slice(0, 220))
            .slice(0, 5)
        : [];

      res.json({ rules });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/companion/generate-pack", async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: "GEMINI_API_KEY is not configured in the server environment.",
        });
        return;
      }

      const topic =
        typeof req.body?.topic === "string" ? req.body.topic.trim().slice(0, 400) : "";
      if (topic.length < 3) {
        res.status(400).json({ error: "Enter a topic or skill area (at least 3 characters)." });
        return;
      }

      const { result: response } = await generateWithFallback(
        [
          { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.HIGH, timeoutMs: 16_000 },
          { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.HIGH, timeoutMs: 20_000 },
        ],
        (candidate) =>
          ai.models.generateContent({
            model: candidate.model,
            contents: `Design a deeply rigorous, high-leverage AI training pack for the topic: "${topic}".
Return:
- rules: exactly 6 crisp, concrete, non-generic imperative instructions a principal expert follows (each <= 180 chars, no numbering, no fluff like "be accurate").
- examples: exactly 3 realistic, tricky user questions and ideal concise expert answers demonstrating real rigor and edge-case mastery on this topic.
- note: 1 compact authoritative cheat-sheet reference note (title <= 60 chars, content <= 900 chars) summarizing invariants, pitfalls, and exact formulas/patterns.`,
            config: {
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                required: ["rules", "examples", "note"],
                properties: {
                  rules: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  examples: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      required: ["question", "answer"],
                      properties: {
                        question: { type: Type.STRING },
                        answer: { type: Type.STRING },
                      },
                    },
                  },
                  note: {
                    type: Type.OBJECT,
                    required: ["title", "content"],
                    properties: {
                      title: { type: Type.STRING },
                      content: { type: Type.STRING },
                    },
                  },
                },
              },
            },
          })
      );

      const parsed = JSON.parse(stripJsonFence(response.text || "{}")) as {
        rules?: unknown[];
        examples?: unknown[];
        note?: { title?: unknown; content?: unknown };
      };

      const rules = Array.isArray(parsed.rules)
        ? parsed.rules
            .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
            .map((r) => r.trim().slice(0, 220))
            .slice(0, 6)
        : [];
      const examples = Array.isArray(parsed.examples)
        ? parsed.examples
            .filter(
              (ex): ex is TrainingExample =>
                Boolean(ex) &&
                typeof (ex as TrainingExample).question === "string" &&
                typeof (ex as TrainingExample).answer === "string" &&
                (ex as TrainingExample).question.trim().length > 0 &&
                (ex as TrainingExample).answer.trim().length > 0
            )
            .map((ex) => ({
              question: ex.question.trim().slice(0, 300),
              answer: ex.answer.trim().slice(0, 480),
            }))
            .slice(0, 3)
        : [];
      const note =
        parsed.note &&
        typeof parsed.note.title === "string" &&
        typeof parsed.note.content === "string" &&
        parsed.note.title.trim().length > 0 &&
        parsed.note.content.trim().length > 0
          ? {
              title: parsed.note.title.trim().slice(0, 80),
              content: parsed.note.content.trim().slice(0, 1400),
            }
          : null;

      res.json({ rules, examples, note });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/companion/reflect", async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: "GEMINI_API_KEY is not configured in the server environment.",
        });
        return;
      }

      const lastReply =
        typeof req.body?.lastReply === "string" ? req.body.lastReply.trim().slice(0, 2500) : "";
      const feedback =
        typeof req.body?.feedback === "string" ? req.body.feedback.trim().slice(0, 1200) : "";

      if (feedback.length < 4) {
        res.status(400).json({ error: "Enter a quick correction or lesson for Mochi." });
        return;
      }

      const { result: response } = await generateWithFallback(
        [
          { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 10_000 },
          { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.HIGH, timeoutMs: 14_000 },
        ],
        (candidate) =>
          ai.models.generateContent({
            model: candidate.model,
            contents: `Convert this user correction/lesson into a permanent rule and an ideal worked Q/A example so an AI coding companion improves permanently.
${lastReply ? `Previous AI reply:\n${lastReply}\n\n` : ""}User correction / preference:\n${feedback}

Return JSON with:
- rule: 1 crisp imperative instruction (<= 170 chars, no numbering)
- example: { question, answer } demonstrating the improved response concisely.`,
            config: {
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                required: ["rule", "example"],
                properties: {
                  rule: { type: Type.STRING },
                  example: {
                    type: Type.OBJECT,
                    required: ["question", "answer"],
                    properties: {
                      question: { type: Type.STRING },
                      answer: { type: Type.STRING },
                    },
                  },
                },
              },
            },
          })
      );

      const parsed = JSON.parse(stripJsonFence(response.text || "{}")) as {
        rule?: unknown;
        example?: { question?: unknown; answer?: unknown };
      };
      const rule = typeof parsed.rule === "string" ? parsed.rule.trim().slice(0, 220) : "";
      const example =
        parsed.example &&
        typeof parsed.example.question === "string" &&
        typeof parsed.example.answer === "string" &&
        parsed.example.question.trim() &&
        parsed.example.answer.trim()
          ? {
              question: parsed.example.question.trim().slice(0, 300),
              answer: parsed.example.answer.trim().slice(0, 480),
            }
          : null;

      res.json({ rule, example });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/companion/benchmark", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: "GEMINI_API_KEY is not configured in the server environment.",
        });
        return;
      }

      const training = sanitizeTrainingPayload(req.body?.training);
      const customTopic =
        typeof req.body?.topic === "string" ? req.body.topic.trim().slice(0, 120) : "";

      const baseSuite: Array<{
        id: string;
        category: string;
        question: string;
        rubric: string;
      }> = [
        {
          id: "async-bug",
          category: "Async & Debugging",
          question:
            "In JS, `items.forEach(async (x) => { await save(x); }); console.log('done');` prints 'done' before saves finish. What's the exact bug and cleanest fix?",
          rubric:
            "Must clearly explain forEach ignores returned promises / runs synchronously and recommend Promise.all(items.map(...)) for parallel or for...of for sequential.",
        },
        {
          id: "algo-bounds",
          category: "Algorithms & Big-O",
          question:
            "Binary search on a sorted array sets `mid = Math.floor((l + r) / 2)` and updates `l = mid` in one branch. Why does it loop forever, how do you fix it, and what is the time/space complexity?",
          rubric:
            "Must identify the 2-element stall (r === l + 1 => mid === l so l = mid never shrinks), fix with l = mid + 1 (or Math.ceil), and state O(log n) time and O(1) iterative space.",
        },
        {
          id: "sql-race",
          category: "SQL & Concurrency",
          question:
            "Two simultaneous requests read `balance = 100`, check `balance >= 80`, then both run `UPDATE accounts SET balance = balance - 80`. How do you make this race-proof in PostgreSQL?",
          rubric:
            "Must spot the read-modify-write / TOCTOU race and fix it atomically in one UPDATE with `WHERE id = $2 AND balance >= $1 RETURNING balance` (or SELECT ... FOR UPDATE inside a transaction) using parameterized values.",
        },
        {
          id: "math-trap",
          category: "Math & Verification",
          question:
            "A test for a disease affecting 1% of people has 99% sensitivity and 5% false-positive rate. If someone tests positive, roughly what is the actual probability they have it?",
          rubric:
            "Must apply Bayes' theorem properly (~16.6% or ~1/6, NOT 95% or 99%): 0.0099 / (0.0099 + 0.0495) ≈ 16.7%.",
        },
      ];

      if (customTopic) {
        baseSuite[3] = {
          id: "custom-topic",
          category: `Custom: ${customTopic.slice(0, 28)}`,
          question: `Give one subtle expert trap people frequently miss in "${customTopic}", the exact concrete fix, and a quick edge case to verify.`,
          rubric: `Must give a genuinely specific, technically accurate pitfall in ${customTopic}, a concrete working fix (not vague advice), and a real edge case check.`,
        };
      }

      const systemInstruction = buildSystemInstruction({
        mandarinMode: false,
        rollingSummary: "",
        behaviorPrompt:
          "You are Mochi, an extraordinarily sharp principal-engineer AI companion being benchmarked.",
        hasScreen: false,
        isFloating: false,
        training,
      });

      const candidates = selectCandidates(training.brainMode, "deep");

      const results = await Promise.all(
        baseSuite.map(async (item) => {
          const itemStart = Date.now();
          const { result: answerResp } = await generateWithFallback(candidates, (candidate) =>
            ai.models.generateContent({
              model: candidate.model,
              contents: item.question,
              config: {
                systemInstruction,
                thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              },
            })
          );
          const mochiReply = (answerResp.text || "").trim().slice(0, 1400);

          const { result: judgeResp } = await generateWithFallback(
            [
              { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 9_000 },
              { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 12_000 },
            ],
            (candidate) =>
              ai.models.generateContent({
                model: candidate.model,
                contents: `Grade this AI answer strictly against the rubric.
Question: ${item.question}
Rubric: ${item.rubric}
AI Answer: ${mochiReply}

Return JSON with:
- passed: boolean (true only if all core rubric requirements are accurate and crisp with zero filler)
- score: integer 0-25 (25 = spotless)
- critique: 1 concise sentence explaining what succeeded or what was missing/weak
- suggestedRule: 1 sharp reusable rule (<= 160 chars) to improve future answers (even if passed, give an optional sharpening rule)
- suggestedExampleAnswer: concise ideal expert answer (<= 380 chars)`,
                config: {
                  thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
                  responseMimeType: "application/json",
                  responseSchema: {
                    type: Type.OBJECT,
                    required: ["passed", "score", "critique", "suggestedRule", "suggestedExampleAnswer"],
                    properties: {
                      passed: { type: Type.BOOLEAN },
                      score: { type: Type.INTEGER },
                      critique: { type: Type.STRING },
                      suggestedRule: { type: Type.STRING },
                      suggestedExampleAnswer: { type: Type.STRING },
                    },
                  },
                },
              })
          );

          const graded = JSON.parse(stripJsonFence(judgeResp.text || "{}")) as {
            passed?: boolean;
            score?: number;
            critique?: string;
            suggestedRule?: string;
            suggestedExampleAnswer?: string;
          };
          const score = Math.max(0, Math.min(25, Math.round(Number(graded.score) || 0)));
          return {
            id: item.id,
            category: item.category,
            question: item.question,
            mochiReply,
            passed: Boolean(graded.passed) && score >= 18,
            score,
            critique: String(graded.critique || "Evaluated.").slice(0, 260),
            suggestedRule: String(graded.suggestedRule || "").trim().slice(0, 220),
            suggestedExample:
              graded.suggestedExampleAnswer && typeof graded.suggestedExampleAnswer === "string"
                ? {
                    question: item.question.slice(0, 300),
                    answer: graded.suggestedExampleAnswer.trim().slice(0, 480),
                  }
                : null,
            latencyMs: Date.now() - itemStart,
          };
        })
      );

      const totalScore = results.reduce((acc, r) => acc + r.score, 0);
      const passedCount = results.filter((r) => r.passed).length;

      res.json({
        score: totalScore,
        maxScore: results.length * 25,
        passedCount,
        totalCount: results.length,
        latencyMs: Date.now() - startedAt,
        results,
      });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/code/agent", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const wantsStream = String(req.headers.accept || "").includes("application/x-ndjson");
    const abortController = new AbortController();
    let streamStarted = false;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    });

    const emit = (event: Record<string, unknown>) => {
      if (!wantsStream || res.writableEnded || abortController.signal.aborted) return;
      if (!streamStarted) {
        streamStarted = true;
        res.status(200);
        res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders?.();
      }
      res.write(`${JSON.stringify(event)}\n`);
    };

    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: "GEMINI_API_KEY is not configured in the server environment.",
        });
        return;
      }

      const body = (req.body || {}) as CodeAgentBody;
      const message = typeof body.message === "string" ? body.message.trim().slice(0, 8000) : "";
      const runtimeErrors = Array.isArray(body.runtimeErrors)
        ? body.runtimeErrors
            .filter((e): e is string => typeof e === "string" && e.trim().length > 0)
            .map((e) => e.trim().slice(0, 320))
            .slice(0, 6)
        : [];

      if (!message && runtimeErrors.length === 0) {
        res.status(400).json({ error: "Enter a coding request or select an error to fix." });
        return;
      }

      if (Array.isArray(body.files)) {
        const rawTotal = body.files.reduce(
          (sum, f) => sum + (f && typeof f.content === "string" ? f.content.length : 0),
          0
        );
        if (rawTotal > 420_000) {
          res.status(400).json({ error: "Project files exceed the 360 KB agent limit." });
          return;
        }
      }

      const projectFiles = sanitizeCodeFiles(body.files);
      const history = Array.isArray(body.history) ? body.history.slice(-16) : [];
      const behaviorPrompt =
        typeof body.behaviorPrompt === "string" ? body.behaviorPrompt.slice(0, 2000) : "";
      const mandarinMode = Boolean(body.mandarinMode);
      const training = sanitizeTrainingPayload(body.training);
      const activeView =
        body.activeView === "code" || body.activeView === "split" ? body.activeView : "preview";

      let contextBlock = "";
      const sel = body.selectedContext;
      if (sel && typeof sel === "object") {
        if (sel.kind === "preview" && typeof sel.selector === "string" && sel.selector.trim()) {
          contextBlock = `USER INSPECTED PREVIEW ELEMENT:\n- tag: ${String(sel.tagName || "element").slice(0, 32)}\n- selector: ${sel.selector.trim().slice(0, 180)}\n- text: ${String(sel.text || "").trim().slice(0, 140)}`;
        } else if (
          sel.kind === "code" &&
          typeof sel.file === "string" &&
          SAFE_CODE_FILENAME_RE.test(sel.file)
        ) {
          const sLine = Math.max(1, Math.floor(Number(sel.startLine) || 1));
          const eLine = Math.max(sLine, Math.floor(Number(sel.endLine) || sLine));
          contextBlock = `USER SELECTED CODE LINES (${sel.file}:${sLine}-${eLine}):\n${String(sel.snippet || "").slice(0, 2400)}`;
        }
      }

      const filesBlock =
        projectFiles.length > 0
          ? projectFiles
              .map(
                (f) =>
                  `=== FILE: ${f.name} (${f.content.split("\n").length} lines) ===\n${addLineNumbers(f.content)}`
              )
              .join("\n\n")
          : "(No files in project yet.)";

      const historyText = history
        .map(
          (t) =>
            `${t.role === "user" ? "User" : "Mochi"}: ${String(t.content || "").slice(0, 1000)}`
        )
        .join("\n");

      const errorsBlock =
        runtimeErrors.length > 0
          ? `LIVE PREVIEW RUNTIME ERRORS:\n${runtimeErrors.map((e, i) => `${i + 1}. ${e}`).join("\n")}`
          : "";

      const promptSections = [
        `Active studio pane: ${activeView}`,
        `CURRENT PROJECT FILES (line numbers "N | " are for reference only — never include them in emitted <<<FILE:...>>> blocks):\n\n${filesBlock}`,
        errorsBlock,
        contextBlock,
        historyText ? `RECENT CHAT:\n${historyText}` : "",
        `USER REQUEST:\n${message || "Diagnose and fix the runtime errors in the preview cleanly."}`,
        "Remember: respond using raw <<<META>>>, <<<REPLY>>>, <<<FILE:name>>>, and <<<TOUR>>> delimiter blocks (no JSON wrapper).",
      ].filter(Boolean);

      const isGame = isGameBuildRequest(message, projectFiles);

      if (wantsStream) {
        heartbeatTimer = setInterval(() => {
          emit({ type: "ping" });
        }, 4_000);
      }

      const systemInstruction = buildCodeAgentInstruction({
        behaviorPrompt,
        mandarinMode,
        training,
        isGame,
      });

      const streamCandidates: Array<{
        model: string;
        thinkingLevel: ThinkingLevel;
        firstChunkTimeoutMs: number;
        idleTimeoutMs: number;
      }> =
        training.brainMode === "fast"
          ? [
              {
                model: "gemini-helium",
                thinkingLevel: ThinkingLevel.LOW,
                firstChunkTimeoutMs: 16_000,
                idleTimeoutMs: 16_000,
              },
              {
                model: "gemini-3.5-flash-lite",
                thinkingLevel: ThinkingLevel.LOW,
                firstChunkTimeoutMs: 14_000,
                idleTimeoutMs: 16_000,
              },
            ]
          : training.brainMode === "max"
            ? [
                {
                  model: "gemini-4-hydrogen",
                  thinkingLevel: ThinkingLevel.MEDIUM,
                  firstChunkTimeoutMs: 26_000,
                  idleTimeoutMs: 20_000,
                },
                {
                  model: "gemini-helium",
                  thinkingLevel: ThinkingLevel.MEDIUM,
                  firstChunkTimeoutMs: 20_000,
                  idleTimeoutMs: 18_000,
                },
                {
                  model: "gemini-3.5-flash-lite",
                  thinkingLevel: ThinkingLevel.LOW,
                  firstChunkTimeoutMs: 18_000,
                  idleTimeoutMs: 16_000,
                },
              ]
            : [
                {
                  model: "gemini-4-hydrogen",
                  thinkingLevel: ThinkingLevel.LOW,
                  firstChunkTimeoutMs: 18_000,
                  idleTimeoutMs: 18_000,
                },
                {
                  model: "gemini-helium",
                  thinkingLevel: ThinkingLevel.LOW,
                  firstChunkTimeoutMs: 16_000,
                  idleTimeoutMs: 18_000,
                },
                {
                  model: "gemini-3.5-flash-lite",
                  thinkingLevel: ThinkingLevel.LOW,
                  firstChunkTimeoutMs: 14_000,
                  idleTimeoutMs: 16_000,
                },
              ];

      emit({ type: "status", phase: "thinking" });

      let rawOutput = "";
      let usedCandidate = streamCandidates[0];
      let lastErr: unknown;

      for (let i = 0; i < streamCandidates.length; i++) {
        const candidate = streamCandidates[i];
        let seenBuffer = "";
        let activeStreamFile: string | null = null;
        let activeFileLines = 0;
        let lastReportedLines = 0;
        const completedFiles = new Set<string>();

        try {
          rawOutput = await streamModelText({
            model: candidate.model,
            thinkingLevel: candidate.thinkingLevel,
            systemInstruction,
            contents: promptSections.join("\n\n"),
            firstChunkTimeoutMs: candidate.firstChunkTimeoutMs,
            idleTimeoutMs: candidate.idleTimeoutMs,
            signal: abortController.signal,
            onTextDelta: (delta) => {
              seenBuffer += delta;
              if (activeStreamFile) {
                const newlines = (delta.match(/\n/g) || []).length;
                activeFileLines += newlines;
              }
              const fileOpenRe = /<<<FILE:([^>\r\n]+)>>>/g;
              let latestMatch: RegExpExecArray | null = null;
              let m: RegExpExecArray | null;
              while ((m = fileOpenRe.exec(seenBuffer)) !== null) {
                latestMatch = m;
              }
              if (latestMatch) {
                const fname = latestMatch[1].trim().replace(/^\.\//, "");
                const afterOpen = seenBuffer.slice(latestMatch.index + latestMatch[0].length);
                const closed = /<<<(?:END_FILE|TOUR|META|REPLY|SNIPPET)>>>/.test(afterOpen);
                if (SAFE_CODE_FILENAME_RE.test(fname)) {
                  if (closed) {
                    if (!completedFiles.has(fname)) {
                      completedFiles.add(fname);
                      emit({ type: "file-done", name: fname });
                    }
                    if (activeStreamFile === fname) {
                      activeStreamFile = null;
                    }
                  } else if (activeStreamFile !== fname) {
                    if (activeStreamFile && !completedFiles.has(activeStreamFile)) {
                      completedFiles.add(activeStreamFile);
                      emit({ type: "file-done", name: activeStreamFile });
                    }
                    activeStreamFile = fname;
                    activeFileLines = (afterOpen.match(/\n/g) || []).length + 1;
                    lastReportedLines = activeFileLines;
                    emit({ type: "file-start", name: fname, lines: activeFileLines });
                  } else if (activeFileLines - lastReportedLines >= 18) {
                    lastReportedLines = activeFileLines;
                    emit({ type: "file-progress", name: fname, lines: activeFileLines });
                  }
                }
              }
            },
          });
          if (activeStreamFile && !completedFiles.has(activeStreamFile)) {
            emit({ type: "file-done", name: activeStreamFile });
          }
          usedCandidate = candidate;
          lastErr = undefined;
          break;
        } catch (err) {
          lastErr = err;
          if (abortController.signal.aborted) {
            if (!res.writableEnded) res.end();
            return;
          }
          if (i < streamCandidates.length - 1) {
            emit({ type: "status", phase: "retrying" });
            await new Promise((r) => setTimeout(r, 200));
            continue;
          }
        }
      }

      if (lastErr !== undefined) {
        throw lastErr;
      }

      const parsed = parseDelimitedCodeResponse(rawOutput);
      let returnedFiles = parsed.files;

      const deletedFiles = Array.isArray(parsed.meta.deleted_files)
        ? Array.from(
            new Set(
              parsed.meta.deleted_files
                .filter(
                  (name): name is string =>
                    typeof name === "string" &&
                    SAFE_CODE_FILENAME_RE.test(name.trim()) &&
                    name.trim().toLowerCase() !== "index.html"
                )
                .map((name) => name.trim())
            )
          ).slice(0, 6)
        : [];

      const rawMode = String(parsed.meta.mode || "").toLowerCase();
      const hasReturnedHtml = returnedFiles.some((f) => f.name.toLowerCase().endsWith(".html"));
      const replaceAll = rawMode === "build" && hasReturnedHtml;

      const composeFinalFiles = (updates: CodeFilePayload[]): CodeFilePayload[] => {
        if (replaceAll) return updates.slice(0, MAX_CODE_FILES);
        const map = new Map<string, CodeFilePayload>();
        for (const f of projectFiles) {
          if (!deletedFiles.some((d) => d.toLowerCase() === f.name.toLowerCase())) {
            map.set(f.name.toLowerCase(), f);
          }
        }
        for (const f of updates) {
          map.set(f.name.toLowerCase(), f);
        }
        return Array.from(map.values()).slice(0, MAX_CODE_FILES);
      };

      const initialCombined = composeFinalFiles(returnedFiles);
      const syntaxIssues = checkJsSyntaxErrors(returnedFiles);
      const domIssues = returnedFiles.length > 0 ? checkMissingDomIds(initialCombined) : [];
      const staticIssues = [...syntaxIssues, ...domIssues];
      let verifiedPass = false;

      if (returnedFiles.length > 0 && (staticIssues.length > 0 || training.doubleCheck)) {
        emit({ type: "status", phase: "verifying" });
        try {
          const auditChecklist = isGame
            ? "Fix ANY JS syntax error, undefined global/method across files, missing DOM ID, wrong `<script src>` order, restart leak, missing `AudioContext.resume()`, or broken canvas DPR/input handling."
            : "Quickly inspect these web app files for broken JS syntax, mismatched DOM IDs/selectors, dead click handlers, or canvas/layout bugs.";

          const auditPrompt = [
            staticIssues.length > 0
              ? `FIX THESE DETECTED ISSUES FIRST:\n${staticIssues.map((s) => `- ${s}`).join("\n")}\n\n${auditChecklist}`
              : auditChecklist,
            "If everything is already rock-solid, output only `OK`. Otherwise output ONLY the fixed file(s) using raw `<<<FILE:filename>>>\\n...complete file...\\n<<<END_FILE>>>` blocks with zero markdown wrappers.",
            `User request: ${message.slice(0, 1200)}`,
            initialCombined
              .map((f) => `<<<FILE:${f.name}>>>\n${f.content}\n<<<END_FILE>>>`)
              .join("\n\n")
              .slice(0, 100_000),
          ].join("\n\n");

          let auditText = "";
          try {
            auditText = await streamModelText({
              model: "gemini-helium",
              thinkingLevel: ThinkingLevel.LOW,
              contents: auditPrompt,
              firstChunkTimeoutMs: 16_000,
              idleTimeoutMs: 16_000,
              signal: abortController.signal,
            });
          } catch {
            auditText = await streamModelText({
              model: "gemini-4-hydrogen",
              thinkingLevel: ThinkingLevel.LOW,
              contents: auditPrompt,
              firstChunkTimeoutMs: 18_000,
              idleTimeoutMs: 16_000,
              signal: abortController.signal,
            });
          }

          if (auditText.trim().toUpperCase() !== "OK" && auditText.includes("<<<FILE:")) {
            const patched = parseDelimitedCodeResponse(auditText).files;
            if (patched.length > 0) {
              const candidateMap = new Map(returnedFiles.map((f) => [f.name.toLowerCase(), f]));
              for (const pf of patched) {
                candidateMap.set(pf.name.toLowerCase(), pf);
              }
              const candidateUpdates = Array.from(candidateMap.values()).slice(0, MAX_CODE_FILES);
              const afterSyntax = checkJsSyntaxErrors(candidateUpdates);
              const afterDom = checkMissingDomIds(composeFinalFiles(candidateUpdates));
              if (afterSyntax.length + afterDom.length <= staticIssues.length) {
                returnedFiles = candidateUpdates;
              }
            }
          }
          verifiedPass = true;
        } catch {
          // Preserve working Pass 1 output cleanly if optional audit fails or stalls
        }
      }

      const finalFiles = composeFinalFiles(returnedFiles);
      const finalFileMap = new Map(finalFiles.map((f) => [f.name.toLowerCase(), f]));

      const tour = parsed.tour
        .slice(0, 5)
        .map((step) => {
          if (!step || typeof step !== "object") return null;
          const s = step as Record<string, unknown>;
          const targetType = s.target_type === "code" ? "code" : "preview";
          const actionRaw = String(s.action || "explain").toLowerCase();
          const action =
            actionRaw === "change" || actionRaw === "warning" ? actionRaw : "explain";
          const label = String(s.label || "Highlight").trim().slice(0, 48);
          const note = String(s.note || "").trim().slice(0, 260);
          if (!note) return null;

          if (targetType === "code") {
            const rawFile = String(s.file || "").trim().replace(/^\.\//, "");
            const matched = finalFileMap.get(rawFile.toLowerCase());
            if (!matched) return null;
            const totalLines = Math.max(1, matched.content.split("\n").length);
            const startLine = Math.max(
              1,
              Math.min(totalLines, Math.floor(Number(s.start_line) || 1))
            );
            const endLine = Math.max(
              startLine,
              Math.min(totalLines, startLine + 24, Math.floor(Number(s.end_line) || startLine))
            );
            return {
              target_type: "code" as const,
              label,
              action,
              note,
              file: matched.name,
              start_line: startLine,
              end_line: endLine,
            };
          }

          const selector =
            typeof s.selector === "string" ? s.selector.trim().slice(0, 180) : "";
          const textHint =
            typeof s.text_hint === "string" ? s.text_hint.trim().slice(0, 80) : "";
          if (!selector && !textHint) return null;
          const demoRaw = String(s.demo_action || "highlight").toLowerCase();
          const demoAction =
            demoRaw === "click" || demoRaw === "pulse" ? demoRaw : "highlight";
          return {
            target_type: "preview" as const,
            label,
            action,
            note,
            selector,
            text_hint: textHint,
            demo_action: demoAction,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      const mode: "build" | "edit" | "answer" =
        returnedFiles.length === 0 && deletedFiles.length === 0
          ? "answer"
          : rawMode === "build"
            ? "build"
            : "edit";

      const projectTitle =
        typeof parsed.meta.project_title === "string"
          ? parsed.meta.project_title.trim().slice(0, 48)
          : "";
      const reply = parsed.reply.trim().slice(0, 2400) || "Done.";
      const codeSnippet = parsed.snippet.slice(0, 6000);

      const payload = {
        mode,
        replace_all: replaceAll,
        project_title: projectTitle,
        reply,
        code_snippet: codeSnippet,
        files: returnedFiles,
        deleted_files: deletedFiles,
        tour,
        meta: {
          model: usedCandidate.model,
          thinkingLevel: String(usedCandidate.thinkingLevel),
          verifiedPass,
          latencyMs: Date.now() - startedAt,
        },
      };

      if (wantsStream) {
        emit({ type: "done", data: payload });
        res.end();
      } else {
        res.json(payload);
      }
    } catch (err) {
      const { status, message } = extractApiError(err);
      if (wantsStream && streamStarted) {
        emit({ type: "error", error: message });
        res.end();
      } else if (!res.headersSent) {
        res.status(status).json({ error: message });
      }
    } finally {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    }
  });

  app.post("/api/companion/transcribe", async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: "GEMINI_API_KEY is not configured in the server environment.",
        });
        return;
      }

      const { audioBase64, mimeType } = (req.body || {}) as {
        audioBase64?: string;
        mimeType?: string;
      };

      if (!audioBase64) {
        res.status(400).json({ error: "Missing audioBase64 payload." });
        return;
      }

      const { result: response } = await generateWithFallback(
        [
          { model: "gemini-3.5-transcribe", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 10_000 },
          { model: "gemini-3.5-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 10_000 },
        ],
        (candidate) =>
          ai.models.generateContent({
            model: candidate.model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: mimeType || "audio/webm",
                    data: audioBase64,
                  },
                },
                {
                  text: "Transcribe this spoken clip accurately. Preserve English and Mandarin Chinese characters if bilingual. Return only the raw transcription.",
                },
              ],
            },
          })
      );

      res.json({ text: (response.text || "").trim() });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/companion/tts", async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: "GEMINI_API_KEY is not configured in the server environment.",
        });
        return;
      }

      const { text, mandarinMode, voiceName } = (req.body || {}) as {
        text?: string;
        mandarinMode?: boolean;
        voiceName?: string;
      };

      const allowedVoices = new Set(["Puck", "Kore", "Zephyr", "Fenrir", "Charon"]);
      const selectedVoice =
        voiceName && allowedVoices.has(voiceName) ? voiceName : "Puck";

      const cleanText = (text || "").trim();
      if (!cleanText) {
        res.status(400).json({ error: "Missing text for TTS." });
        return;
      }

      const response = await withRetry(() =>
        ttsAi.models.generateContent({
          model: "gemini-3.8-flash-lite-tts",
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: cleanText,
                  speechMetadata: {
                    style: mandarinMode
                      ? "Friendly, clear bilingual companion speaking naturally"
                      : "Warm, crisp, upbeat desktop companion",
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: selectedVoice },
              },
            },
          },
        })
      );

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

      if (!base64Audio) {
        res.status(502).json({ error: "TTS model returned no audio payload." });
        return;
      }

      res.json({ audioBase64: base64Audio, mimeType: "audio/wav" });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // --- Mochi Code (Terminal CLI + Transparent Desktop Mascot) ---
  function resolveSafeOrigin(req: Request): string {
    const configured = process.env.APP_URL?.trim();
    if (configured) {
      try {
        const parsed = new URL(configured);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          return parsed.origin;
        }
      } catch {
        // fall through to validated headers
      }
    }
    const rawProto = String(req.headers["x-forwarded-proto"] || req.protocol || "https")
      .split(",")[0]
      .trim()
      .toLowerCase();
    const proto = rawProto === "http" ? "http" : "https";
    const rawHost = String(req.headers["x-forwarded-host"] || req.headers.host || "localhost:3000")
      .split(",")[0]
      .trim();
    const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) ? rawHost : "localhost:3000";
    return `${proto}://${safeHost}`;
  }

  app.get("/api/mochi-code/install.sh", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(getInstallShSource(resolveSafeOrigin(req)));
  });

  app.get("/api/mochi-code/install.ps1", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(getInstallPs1Source(resolveSafeOrigin(req)));
  });

  app.get("/api/mochi-code/mochi-code.mjs", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="mochi-code.mjs"');
    res.setHeader("Cache-Control", "no-store");
    res.send(getMochiCodeCliSource(resolveSafeOrigin(req)));
  });

  app.get("/api/mochi-code/overlay.py", (_req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/x-python; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="overlay.py"');
    res.setHeader("Cache-Control", "no-store");
    res.send(getMochiOverlayPySource());
  });

  app.get("/api/mochi-code/version", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ cliVersion: 12, overlayVersion: 12 });
  });

  app.post("/api/mochi-code/turn", async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: "GEMINI_API_KEY is not configured in the server environment.",
        });
        return;
      }

      const body = (req.body || {}) as {
        message?: unknown;
        cwdName?: unknown;
        projectTree?: unknown;
        history?: unknown;
        brainMode?: unknown;
        screenImageBase64?: unknown;
        fromOverlay?: unknown;
      };

      const message = typeof body.message === "string" ? body.message.trim().slice(0, 12_000) : "";
      if (!message) {
        res.status(400).json({ error: "Missing message." });
        return;
      }

      const cwdName =
        typeof body.cwdName === "string" ? body.cwdName.replace(/[^\w.-]/g, "").slice(0, 80) : "project";
      const projectTree =
        typeof body.projectTree === "string" ? body.projectTree.slice(0, 6_000) : "";
      const fromOverlay = Boolean(body.fromOverlay);
      const brainMode: BrainMode =
        body.brainMode === "fast" || body.brainMode === "max" ? body.brainMode : "smart";

      const rawHistory = Array.isArray(body.history) ? body.history.slice(-10) : [];
      const historyText = rawHistory
        .filter((t): t is { role?: unknown; content?: unknown } => Boolean(t && typeof t === "object"))
        .map((t) => {
          const role = t.role === "assistant" ? "Mochi" : "User";
          const content = typeof t.content === "string" ? t.content.slice(0, 900) : "";
          return content ? `${role}: ${content}` : "";
        })
        .filter(Boolean)
        .join("\n");

      const rawScreenStr = typeof body.screenImageBase64 === "string" ? body.screenImageBase64 : "";
      const screenB64 =
        rawScreenStr.length > 100
          ? rawScreenStr.replace(/^data:image\/[\w+.-]+;base64,/, "")
          : "";
      const screenMime = screenB64.startsWith("/9j/")
        ? "image/jpeg"
        : screenB64.startsWith("UklGR")
          ? "image/webp"
          : "image/png";

      const sysInstruction = [
        "You are Mochi Code, a sharp, friendly coding agent (like Claude Code) paired with a flying desktop companion.",
        "You can simply chat, answer questions, read/highlight the user's screen, inspect project files, or build apps when explicitly asked.",
        "RULES:",
        "1. Answer the user's LATEST message directly and concisely in plain English. For normal conversation, greetings, questions, opinions, jokes, or screen reading, ALWAYS return `actions: []` and `done: true` — NEVER create or write files unless the user explicitly asks you to build, create, make, edit, or save an app/file!",
        fromOverlay
          ? "2. This request came from the floating desktop mascot popup. ONLY emit `write` actions if the user EXPLICITLY asks you to build/create/make/save an app, page, or file on their Desktop (prefix every path with `desktop/<app-folder>/<file>`, e.g. `desktop/timer/index.html`, containing complete working zero-dependency code, and set `done: false`). Do NOT emit `read`, `search`, or `run` actions from the overlay popup. For all chatting and questions, return `actions: []` and `done: true`."
          : "2. ACTION-FIRST RULE (ONLY when explicitly asked to build/create/edit/fix/inspect files): If the user clearly asks you to build, create, make, edit, fix, refactor, or save files, NEVER reply 'Creating...', 'Building...', or 'Alright, let's build it!' with empty actions — immediately emit concrete `actions` (`read`/`search` first for existing files, or `write` with complete non-empty `content` for new files) and set `done: false`. For normal conversation, questions, or Q&A, return `actions: []` and `done: true`.",
        "3. Allowed action types: 'read' (path), 'search' (query), 'write' (path + complete valid non-empty file content + reason), 'run' (safe single command without shell pipes/chains + reason). If the user asks to save/put something on their Desktop, ALWAYS prefix paths with `desktop/<folder-name>/<file>` (e.g. `desktop/timer/index.html`). Otherwise use relative paths directly inside the active folder (e.g. `index.html`, `style.css`, `app.js` — NEVER prefix with the active folder name). For unused fields on an action, pass `\"\"`.",
        "4. When asked to build a standalone app, keep it crisp, polished, and zero-dependency HTML/CSS/JS (prefer 1 self-contained `index.html` or 2–3 compact files that work directly when opened in a browser) unless the existing project already uses a framework. Never write placeholders, TODOs, or ellipsis comments.",
        "5. Never propose destructive commands (rm -rf, sudo, curl|sh, formatting disks, touching paths outside the project or `desktop/`).",
        "6. Set `done: true` and `actions: []` for ALL normal chat, Q&A, advice, explanations, screen reading, clarifying questions, or when a task is finished.",
        screenB64
          ? "7. A live desktop screenshot IS attached. Read exact visible text, product prices/ratings, code errors, buttons, or game states carefully. ALSO populate `highlights` with 1 to 4 tight bounding boxes (normalized 0..1000 coordinates: x1=left, y1=top, x2=right, y2=bottom) pointing directly at the exact items/buttons/errors you are referring to! Give each a very short `label` (2-4 words max, e.g. 'Best pick', 'Click here', 'Syntax error') and `color` ('amber' for best pick/focus, 'teal' for good info/alt, 'coral' for warning/error)."
          : "7. No screenshot is attached for this message. Return `highlights: []`. Do NOT mention screen permissions, Screen Recording, or `/permissions` unless the user is explicitly asking you to look at or read their screen right now.",
      ].join("\n");

      const allowedTypes = new Set(["read", "search", "write", "run"]);
      const allowedColors = new Set(["amber", "teal", "coral"]);
      const isConversationalQuestion = (text: string) => {
        const s = text.trim();
        if (!s) return true;
        const explicitCommandStart =
          /^(build|create|make|generate|scaffold|write|fix|refactor|implement|clone|save|put|построй|создай|сделай|исправь|напиши|почини)\b/i.test(s) ||
          /^(can|could|would)\s+you\s+(please\s+)?(build|create|make|generate|put|save|write|fix)\b/i.test(s);
        if (explicitCommandStart) return false;
        if (
          /\?\s*$/.test(s) ||
          /^(why|what|how|who|when|where|which|is|are|was|were|do|does|did|can|could|would|should|hi|hey|hello|yo|sup|thanks|thank\s+you|ok|okay|cool|nice|huh|hm|hmm|почему|зачем|как|что|кто|где|когда|какой|какая|привет|эй|хей|спасибо)\b/i.test(s)
        ) {
          return true;
        }
        return false;
      };
      const isActionRequest =
        !isConversationalQuestion(message) &&
        (/\b(build|create|make|generate|scaffold|write|implement|refactor|clone|edit|fix)\b\s+(me\s+|a\s+|an\s+|the\s+|my\s+|some\s+|this\s+)/i.test(message) ||
          /\b(put|save)\s+.+\s+(on|to|in)\s+(my\s+)?desktop\b/i.test(message) ||
          /^(build|create|make|generate|scaffold|fix|refactor|edit|update|continue)\b/i.test(message.trim()) ||
          /\b(построй|создай|сделай|исправь|напиши|почини)\b/i.test(message));
      const isPromiseOnlyReply = (text: string) =>
        /\b(creating|building|writing|generating)\s+(your|the|a|an|this|files|app|project|page|timer|game|site)\b|\blet'?s\s+(build|create|make)\s+(it|that|this|your|a|an)\b|\bi'?ll\s+(build|create|make|write)\s+(it|that|this|your|a|an|the)\b|\bi'?m\s+(creating|building|writing|making)\s+(it|that|this|your|a|an|the)\b/i.test(
          text
        );

      const normalizeDesktopOrRelPath = (rawPath: string) => {
        const cleaned = rawPath.trim().replace(/\\/g, "/").replace(/^~\/desktop\//i, "desktop/").replace(/^\/?desktop\//i, "desktop/");
        if (/^desktop\//i.test(cleaned)) {
          return "desktop/" + cleaned.slice("desktop/".length).replace(/^\/+/, "");
        }
        return cleaned.replace(/^\.\//, "");
      };

      const parseTurn = (rawText: string) => {
        let parsed: { reply?: unknown; done?: unknown; actions?: unknown; highlights?: unknown } = {};
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = { reply: "", done: true, actions: [], highlights: [] };
        }
        const safeActions = Array.isArray(parsed.actions)
          ? parsed.actions
              .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
              .slice(0, 6)
              .filter((a) => {
                const t = String(a.type);
                if (!allowedTypes.has(t)) return false;
                if (fromOverlay && t !== "write") return false;
                if (t === "write") {
                  if (typeof a.path !== "string" || !a.path.trim()) return false;
                  if (typeof a.content !== "string" || !a.content.trim()) return false;
                  const p = normalizeDesktopOrRelPath(a.path);
                  if (fromOverlay && !p.toLowerCase().startsWith("desktop/")) return false;
                  if (p.split("/").some((seg) => seg === "..")) return false;
                  return true;
                }
                if (t === "read") return typeof a.path === "string" && a.path.trim().length > 0;
                if (t === "search") return typeof a.query === "string" && a.query.trim().length > 0;
                if (t === "run") return typeof a.command === "string" && a.command.trim().length > 0;
                return false;
              })
              .map((a) => ({
                type: String(a.type),
                path:
                  typeof a.path === "string"
                    ? normalizeDesktopOrRelPath(a.path).slice(0, 260)
                    : undefined,
                query: typeof a.query === "string" ? a.query.trim().slice(0, 160) : undefined,
                content: typeof a.content === "string" ? a.content.slice(0, 80_000) : undefined,
                command: typeof a.command === "string" ? a.command.trim().slice(0, 220) : undefined,
                reason: typeof a.reason === "string" ? a.reason.slice(0, 180) : undefined,
              }))
          : [];

        const safeHighlights =
          screenB64 && Array.isArray(parsed.highlights)
            ? parsed.highlights
                .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === "object"))
                .slice(0, 4)
                .map((h) => {
                  const rawX1 = Number(h.x1);
                  const rawY1 = Number(h.y1);
                  const rawX2 = Number(h.x2);
                  const rawY2 = Number(h.y2);
                  if (![rawX1, rawY1, rawX2, rawY2].every(Number.isFinite)) return null;
                  const x1 = Math.max(0, Math.min(980, Math.round(Math.min(rawX1, rawX2))));
                  const y1 = Math.max(0, Math.min(980, Math.round(Math.min(rawY1, rawY2))));
                  const x2 = Math.max(x1 + 20, Math.min(1000, Math.round(Math.max(rawX1, rawX2))));
                  const y2 = Math.max(y1 + 20, Math.min(1000, Math.round(Math.max(rawY1, rawY2))));
                  const colorStr = String(h.color || "amber").toLowerCase();
                  return {
                    label: typeof h.label === "string" ? h.label.trim().slice(0, 38) : "",
                    x1,
                    y1,
                    x2,
                    y2,
                    color: allowedColors.has(colorStr) ? colorStr : "amber",
                  };
                })
                .filter((h): h is NonNullable<typeof h> => h !== null)
            : [];

        return {
          reply: typeof parsed.reply === "string" ? parsed.reply : "",
          done: safeActions.length === 0,
          actions: safeActions,
          highlights: safeHighlights,
        };
      };

      const runOnce = async (extraNudge?: string) => {
        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
          {
            text: [
              `Active project folder: ${cwdName}`,
              projectTree ? `Project tree:\n${projectTree}` : "Project tree: (empty folder)",
              historyText ? `Recent conversation:\n${historyText}` : "",
              `User message:\n${message}`,
              extraNudge || "",
            ]
              .filter(Boolean)
              .join("\n\n"),
          },
        ];

        if (screenB64) {
          parts.push({
            inlineData: {
              mimeType: screenMime,
              data: screenB64,
            },
          });
        }

        const baseCandidates = selectCandidates(
          brainMode,
          screenB64 ? "deep" : "standard"
        );
        const candidates = isActionRequest
          ? baseCandidates.map((c, idx) => ({
              ...c,
              thinkingLevel: brainMode === "max" ? c.thinkingLevel : ThinkingLevel.LOW,
              timeoutMs: idx === 0 ? 24_000 : idx === 1 ? 18_000 : 14_000,
            }))
          : baseCandidates;

        const { result: response } = await generateWithFallback(candidates, (candidate) =>
          withTimeout(
            ai.models.generateContent({
              model: candidate.model,
              contents: [{ role: "user", parts }],
              config: {
                systemInstruction: sysInstruction,
                thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
                maxOutputTokens: isActionRequest ? 8192 : 4096,
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    reply: { type: Type.STRING },
                    done: { type: Type.BOOLEAN },
                    actions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          type: { type: Type.STRING, enum: ["read", "search", "write", "run"] },
                          path: { type: Type.STRING },
                          query: { type: Type.STRING },
                          content: { type: Type.STRING },
                          command: { type: Type.STRING },
                          reason: { type: Type.STRING },
                        },
                        required: ["type", "path", "query", "content", "command", "reason"],
                      },
                    },
                    highlights: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          label: { type: Type.STRING },
                          x1: { type: Type.INTEGER },
                          y1: { type: Type.INTEGER },
                          x2: { type: Type.INTEGER },
                          y2: { type: Type.INTEGER },
                          color: { type: Type.STRING, enum: ["amber", "teal", "coral"] },
                        },
                        required: ["label", "x1", "y1", "x2", "y2", "color"],
                      },
                    },
                  },
                  required: ["reply", "done", "actions", "highlights"],
                },
              },
            }),
            candidate.timeoutMs,
            candidate.model
          )
        );

        return parseTurn((response.text || "").trim());
      };

      let result = await runOnce();

      if (
        result.actions.length === 0 &&
        !message.startsWith("Tool results for") &&
        isActionRequest &&
        (isPromiseOnlyReply(result.reply) || !result.reply.trim())
      ) {
        const pathHint =
          fromOverlay || /desktop|рабоч/i.test(message)
            ? "desktop/my-app/index.html"
            : "index.html";
        const retried = await runOnce(
          `CRITICAL: The user explicitly asked you to build/create/edit something, but your previous reply ("${result.reply.slice(0, 140)}") emitted NO valid actions. Emit the concrete \`write\` action(s) RIGHT NOW (for example \`{ "type": "write", "path": "${pathHint}", "query": "", "content": "<!DOCTYPE html>...", "command": "", "reason": "Create working app" }\`) with COMPLETE working code and set \`done: false\`.`
        );
        if (retried.actions.length > 0) {
          result = retried;
        } else if (isPromiseOnlyReply(result.reply) || !result.reply.trim()) {
          result = {
            reply:
              "I couldn't generate the files on that try. Try asking for one clear app (e.g. 'build a timer app on my desktop') or switch to `/mode fast`.",
            done: true,
            actions: [],
            highlights: result.highlights,
          };
        }
      }

      res.json(result);
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/mochi-code/pilot", async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: "GEMINI_API_KEY is not configured in the server environment.",
        });
        return;
      }

      const body = (req.body || {}) as {
        goal?: unknown;
        mode?: unknown;
        os?: unknown;
        screenImageBase64?: unknown;
        actionLog?: unknown;
        screenWidth?: unknown;
        screenHeight?: unknown;
        brainMode?: unknown;
      };

      const goal = typeof body.goal === "string" ? body.goal.trim().slice(0, 1_500) : "";
      if (!goal) {
        res.status(400).json({ error: "Missing goal." });
        return;
      }

      const mode = body.mode === "pilot" ? "pilot" : "cursor";
      const osName =
        body.os === "Darwin" || body.os === "Linux" || body.os === "Windows" ? body.os : "Windows";
      const modKey = osName === "Darwin" ? "cmd" : "ctrl";
      const brainMode: BrainMode =
        body.brainMode === "fast" || body.brainMode === "max" ? body.brainMode : "smart";

      const rawScreenStr = typeof body.screenImageBase64 === "string" ? body.screenImageBase64 : "";
      if (rawScreenStr.length < 100 || rawScreenStr.length > 14_000_000) {
        res.status(400).json({ error: "A valid screenshot is required for cursor guidance." });
        return;
      }
      const screenB64 = rawScreenStr.replace(/^data:image\/[\w+.-]+;base64,/, "");
      const screenMime = screenB64.startsWith("/9j/")
        ? "image/jpeg"
        : screenB64.startsWith("UklGR")
          ? "image/webp"
          : "image/png";

      const screenW = Number.isFinite(Number(body.screenWidth))
        ? Math.max(320, Math.min(8192, Math.round(Number(body.screenWidth))))
        : 1440;
      const screenH = Number.isFinite(Number(body.screenHeight))
        ? Math.max(240, Math.min(4320, Math.round(Number(body.screenHeight))))
        : 900;

      const rawLog = Array.isArray(body.actionLog) ? body.actionLog.slice(-12) : [];
      const logText = rawLog
        .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
        .map((entry, idx) => `${idx + 1}. ${entry.trim().slice(0, 220)}`)
        .join("\n");

      const allowedActions = new Set([
        "move",
        "click",
        "double_click",
        "type",
        "hotkey",
        "scroll",
        "wait",
        "done",
      ]);

      const sysInstruction = [
        mode === "pilot"
          ? `You are Mochi Pilot on ${osName}, directly controlling the user's computer through Mochi's orange cursor to finish their goal accurately and fast.`
          : `You are Mochi Pointer on ${osName}, moving Mochi's independent orange cursor to show the user where to look or click next without touching their real mouse.`,
        "Return ONLY valid JSON matching the schema.",
        "COORDINATES: x and y are normalized integers from 0 to 1000 (0,0 = top-left, 1000,1000 = bottom-right of the attached screenshot). Aim squarely at the center of the exact visible button, code editor, input box, tab, link, or icon.",
        mode === "cursor"
          ? "MODE RULE: You are in Own Cursor (guide-only) mode. ONLY return `action: \"move\"` (to point Mochi's orange cursor at the exact spot) or `action: \"done\"` (if the goal is already complete or clearly answered). NEVER return click, double_click, type, hotkey, or scroll."
          : [
              "MODE RULE: Pick the SINGLE next real action toward the user's goal (`move`, `click`, `double_click`, `type`, `hotkey`, `scroll`, `wait`, or `done`).",
              `Use \`${modKey}+a\` (select all), \`${modKey}+l\` (browser address bar), \`${modKey}+s\` (save), \`enter\`, etc. for ${osName}.`,
              "FAST & EXACT TYPING: `type` automatically clicks `(x, y)` first (when x>0,y>0), pastes `text` cleanly via clipboard so EVERY character and newline arrives intact, AND presses Enter immediately when `submit: true`! So to search Google/YouTube/the web or a browser search bar, DO NOT waste a separate click or separate Enter step — emit ONE single `type` action with `(x, y)` centered inside the search box (or address bar), `text: \"2026 films\"`, and `submit: true`!",
              "WRITING CODE INTO AN EDITOR: Emit `type` with `(x, y)` inside the code editor area, `text` set to the FULL clean working code (multi-line with \\n), and `submit: false` (unless sending a chat prompt). If replacing existing placeholder code, emit `hotkey` `" + modKey + "+a` with `(x, y)` inside the editor first, then `type` on the next step.",
              "ANTI-DISTRACTION: NEVER click 'Customize Chrome', wallpaper/theme buttons, pencil icons in browser corners, profile avatars, or unrelated sidebar links unless the user specifically asked for them! Ignore any small floating 'Mochi' mascot window or popup box when aiming.",
              "If a previous `type` action did NOT visibly fill the box on the fresh screenshot, do NOT click random buttons — retry clicking/focusing the box (or use `" + modKey + "+l` for a browser search) cleanly.",
              "Use `done` as soon as the goal is visibly achieved.",
            ].join("\n"),
        "SAFETY RULES (STRICT):",
        "- NEVER type passwords, 2FA/verification codes, credit card numbers, banking info, or API keys. If a screen asks for credentials or payment details, return `action: \"done\"` and politely ask the user to enter it themselves.",
        "- NEVER click irreversible destructive buttons (delete account/files, empty trash, purchase/checkout/pay, send money, format disk, change admin/security settings). Return `action: \"done\"` and tell the user what to review.",
        "- If you seem stuck after repeating the same action twice, return `action: \"done\"` with a brief honest tip.",
        "Keep `reason` very short (2 to 4 words, e.g. 'Searching 2026 films', 'Pasting code', 'All done') because it renders right next to Mochi's cursor.",
        "Keep `reply` friendly and concise (1 short sentence).",
        "For unused fields, pass `\"\"` for strings, `0` for `dy`, `0` for `ms`, `false` for `submit`, and `\"left\"` for `button`.",
      ].join("\n");

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
        {
          text: [
            `User goal: ${goal}`,
            `OS: ${osName} | Screen size: ${screenW}x${screenH}`,
            logText ? `Actions already taken:\n${logText}` : "Actions already taken: none yet",
            "Look carefully at the fresh screenshot and return the next single action.",
          ].join("\n\n"),
        },
        {
          inlineData: {
            mimeType: screenMime,
            data: screenB64,
          },
        },
      ];

      const baseCandidates = selectCandidates(brainMode, "deep");
      const candidates = baseCandidates.map((c, idx) => ({
        ...c,
        thinkingLevel: brainMode === "fast" ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM,
        timeoutMs: idx === 0 ? 20_000 : 14_000,
      }));

      const { result: response } = await generateWithFallback(candidates, (candidate) =>
        withTimeout(
          ai.models.generateContent({
            model: candidate.model,
            contents: [{ role: "user", parts }],
            config: {
              systemInstruction: sysInstruction,
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              maxOutputTokens: 3072,
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  action: {
                    type: Type.STRING,
                    enum: ["move", "click", "double_click", "type", "hotkey", "scroll", "wait", "done"],
                  },
                  x: { type: Type.INTEGER },
                  y: { type: Type.INTEGER },
                  button: { type: Type.STRING, enum: ["left", "right"] },
                  text: { type: Type.STRING },
                  submit: { type: Type.BOOLEAN },
                  keys: { type: Type.STRING },
                  dy: { type: Type.INTEGER },
                  ms: { type: Type.INTEGER },
                  reason: { type: Type.STRING },
                  reply: { type: Type.STRING },
                },
                required: ["action", "x", "y", "button", "text", "submit", "keys", "dy", "ms", "reason", "reply"],
              },
            },
          }),
          candidate.timeoutMs,
          candidate.model
        )
      );

      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse((response.text || "").trim());
      } catch {
        parsed = {};
      }

      let action = typeof parsed.action === "string" ? parsed.action.toLowerCase().trim() : "done";
      if (!allowedActions.has(action)) action = "done";
      if (mode === "cursor" && action !== "move" && action !== "done") {
        action = "move";
      }

      const rawX = Number(parsed.x);
      const rawY = Number(parsed.y);
      const x = Number.isFinite(rawX) ? Math.max(0, Math.min(1000, Math.round(rawX))) : 500;
      const y = Number.isFinite(rawY) ? Math.max(0, Math.min(1000, Math.round(rawY))) : 500;
      const button = parsed.button === "right" ? "right" : "left";
      const text = typeof parsed.text === "string" ? parsed.text.slice(0, 4000) : "";
      const submit = Boolean(parsed.submit);
      const keys = typeof parsed.keys === "string"
        ? parsed.keys.toLowerCase().replace(/[^a-z0-9+_-]/g, "").slice(0, 40)
        : "";
      const rawDy = Number(parsed.dy);
      const dy = Number.isFinite(rawDy) ? Math.max(-6, Math.min(6, Math.round(rawDy))) : 0;
      const rawMs = Number(parsed.ms);
      const ms = Number.isFinite(rawMs) ? Math.max(0, Math.min(2500, Math.round(rawMs))) : 500;
      const reason = typeof parsed.reason === "string" ? parsed.reason.trim().slice(0, 44) : "";
      const reply = typeof parsed.reply === "string" ? parsed.reply.trim().slice(0, 240) : "";

      res.json({ action, x, y, button, text, submit, keys, dy, ms, reason, reply });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.use("/api/plugins", createPluginRouter());

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith(".webmanifest")) {
            res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
          } else if (filePath.endsWith("sw.js")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Mochi Desk server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
