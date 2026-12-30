import { Router, type Request, type Response } from "express";

/**
 * Real working plugin proxy routes for Mochi.
 * - Zero fake/mocked responses: every endpoint calls the real official upstream API.
 * - Zero raw credentials exposed to the browser: all private keys live in server-side process.env.
 * - Strict HTTPS allowlisted hosts only (prevents SSRF) and input validation on every route.
 */
export function createPluginRouter(): Router {
  const router = Router();

  const hasEnv = (name: string) => Boolean(process.env[name]?.trim());

  const safeFetchJson = async (
    url: string,
    init?: RequestInit,
    timeoutMs = 10_000
  ): Promise<{ ok: boolean; status: number; data: any }> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      const text = await res.text();
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { raw: text.slice(0, 1000) };
      }
      return { ok: res.ok, status: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  };

  // Plugin availability status (never returns secret values — booleans only)
  router.get("/status", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      gmail: true, // client-side Google OAuth popup (in-memory token)
      weather: true,
      hackernews: true,
      devto: true,
      wikipedia: true,
      crypto: true,
      dictionary: true,
      robloxPublic: true,
      robloxCloud: hasEnv("ROBLOX_API_KEY"),
      githubPublic: true,
      githubWrite: hasEnv("GITHUB_TOKEN"),
      telegram: hasEnv("TELEGRAM_BOT_TOKEN"),
      higgsfield: hasEnv("HF_API_KEY_ID") && hasEnv("HF_API_KEY_SECRET"),
      discord: hasEnv("DISCORD_WEBHOOK_URL"),
      slack: hasEnv("SLACK_WEBHOOK_URL"),
      notion: hasEnv("NOTION_API_KEY"),
      linear: hasEnv("LINEAR_API_KEY"),
    });
  });

  // ── 1. Weather (Open-Meteo — zero key) ──────────────────────────────────
  router.get("/weather", async (req: Request, res: Response) => {
    const city = String(req.query.city || "").trim().slice(0, 80);
    if (!city) {
      res.status(400).json({ error: "Enter a city name." });
      return;
    }
    try {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`;
      const geo = await safeFetchJson(geoUrl);
      const place = geo.data?.results?.[0];
      if (!place) {
        res.status(404).json({ error: `City "${city}" not found.` });
        return;
      }
      const wUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,weather_code&timezone=auto&forecast_days=5`;
      const w = await safeFetchJson(wUrl);
      if (!w.ok) {
        res.status(w.status).json({ error: "Weather lookup failed." });
        return;
      }
      res.json({
        location: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
        timezone: w.data?.timezone || "",
        current: w.data?.current || {},
        units: w.data?.current_units || {},
        daily: w.data?.daily || {},
      });
    } catch {
      res.status(502).json({ error: "Couldn't reach Open-Meteo right now." });
    }
  });

  // ── 2. Hacker News (zero key) ───────────────────────────────────────────
  router.get("/hackernews", async (req: Request, res: Response) => {
    const feed = req.query.feed === "new" ? "newstories" : req.query.feed === "best" ? "beststories" : "topstories";
    try {
      const idsRes = await safeFetchJson(`https://hacker-news.firebaseio.com/v0/${feed}.json`);
      const ids: number[] = Array.isArray(idsRes.data) ? idsRes.data.slice(0, 10) : [];
      const items = await Promise.all(
        ids.map(async (id) => {
          const item = await safeFetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, undefined, 6_000);
          return item.ok && item.data ? item.data : null;
        })
      );
      res.json({
        stories: items
          .filter((i): i is Record<string, any> => Boolean(i && i.title))
          .map((i) => ({
            id: i.id,
            title: String(i.title),
            url: typeof i.url === "string" && /^https?:\/\//i.test(i.url) ? i.url : `https://news.ycombinator.com/item?id=${i.id}`,
            score: Number(i.score || 0),
            by: String(i.by || ""),
            comments: Number(i.descendants || 0),
          })),
      });
    } catch {
      res.status(502).json({ error: "Couldn't reach Hacker News." });
    }
  });

  // ── 3. DEV Community (zero key) ─────────────────────────────────────────
  router.get("/devto", async (req: Request, res: Response) => {
    const rawTag = String(req.query.tag || "javascript")
      .trim()
      .toLowerCase()
      .replace(/^#/, "");
    if (!/^[a-z0-9]{1,32}$/.test(rawTag)) {
      res.status(400).json({ error: "Enter a valid tag (letters and numbers, e.g. gamedev)." });
      return;
    }
    try {
      const r = await safeFetchJson(
        `https://dev.to/api/articles?tag=${encodeURIComponent(rawTag)}&per_page=10`,
        { headers: { "User-Agent": "MochiCompanion/1.0" } }
      );
      if (!r.ok || !Array.isArray(r.data)) {
        res.status(r.ok ? 502 : r.status).json({ error: `Couldn't load #${rawTag} articles (HTTP ${r.status}).` });
        return;
      }
      res.json({
        tag: rawTag,
        articles: r.data
          .filter((a: any) => a && a.title)
          .map((a: any) => ({
            id: String(a.id),
            title: String(a.title),
            author: String(a.user?.username || a.user?.name || ""),
            reactions: Number(a.public_reactions_count || 0),
            comments: Number(a.comments_count || 0),
            published: String(a.readable_publish_date || ""),
            url: String(a.url || ""),
          })),
      });
    } catch {
      res.status(502).json({ error: "Couldn't reach DEV Community right now." });
    }
  });

  // ── 4. Wikipedia (zero key) ─────────────────────────────────────────────
  router.get("/wikipedia", async (req: Request, res: Response) => {
    const q = String(req.query.q || "").trim().slice(0, 120);
    if (!q) {
      res.status(400).json({ error: "Enter a topic to search." });
      return;
    }
    try {
      const r = await safeFetchJson(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(q.replace(/\s+/g, "_"))}`,
        { headers: { "User-Agent": "MochiCompanion/1.0" } }
      );
      if (r.status === 404) {
        res.status(404).json({ error: `No Wikipedia article found for "${q}".` });
        return;
      }
      if (!r.ok) {
        res.status(r.status).json({ error: "Wikipedia lookup failed." });
        return;
      }
      res.json({
        title: String(r.data?.title || q),
        description: String(r.data?.description || ""),
        extract: String(r.data?.extract || ""),
        url: String(r.data?.content_urls?.desktop?.page || ""),
        thumbnail: typeof r.data?.thumbnail?.source === "string" ? r.data.thumbnail.source : "",
      });
    } catch {
      res.status(502).json({ error: "Couldn't reach Wikipedia." });
    }
  });

  // ── 5. Crypto & Currency (zero key) ─────────────────────────────────────
  router.get("/crypto", async (_req: Request, res: Response) => {
    try {
      const [cg, fx] = await Promise.all([
        safeFetchJson(
          "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana,dogecoin&vs_currencies=usd&include_24hr_change=true"
        ),
        safeFetchJson("https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,JPY,CAD"),
      ]);
      res.json({
        crypto: cg.ok ? cg.data : {},
        fx: fx.ok ? { base: fx.data?.base || "USD", date: fx.data?.date || "", rates: fx.data?.rates || {} } : { base: "USD", rates: {} },
      });
    } catch {
      res.status(502).json({ error: "Couldn't fetch live market rates." });
    }
  });

  // ── 6. Dictionary (zero key) ────────────────────────────────────────────
  router.get("/dictionary", async (req: Request, res: Response) => {
    const word = String(req.query.word || "").trim().slice(0, 60);
    if (!/^[A-Za-z\- ]{1,60}$/.test(word)) {
      res.status(400).json({ error: "Enter an English word." });
      return;
    }
    try {
      const r = await safeFetchJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
      if (!r.ok || !Array.isArray(r.data) || !r.data[0]) {
        res.status(404).json({ error: `No definition found for "${word}".` });
        return;
      }
      const entry = r.data[0];
      res.json({
        word: String(entry.word || word),
        phonetic: String(entry.phonetic || entry.phonetics?.find((p: any) => p.text)?.text || ""),
        meanings: (entry.meanings || []).slice(0, 3).map((m: any) => ({
          partOfSpeech: String(m.partOfSpeech || ""),
          definitions: (m.definitions || []).slice(0, 2).map((d: any) => ({
            definition: String(d.definition || ""),
            example: String(d.example || ""),
          })),
        })),
      });
    } catch {
      res.status(502).json({ error: "Couldn't reach Dictionary API." });
    }
  });

  // ── 7. Roblox Studio & Live Games (public lookup + Open Cloud v2) ──────
  router.get("/roblox/game", async (req: Request, res: Response) => {
    const rawId = String(req.query.id || "").trim();
    const kind = req.query.kind === "universe" ? "universe" : "place";
    if (!/^\d{3,20}$/.test(rawId)) {
      res.status(400).json({ error: "Enter a numeric Roblox Place ID or Universe ID." });
      return;
    }
    try {
      let universeId = rawId;
      if (kind === "place") {
        const uRes = await safeFetchJson(`https://apis.roblox.com/universes/v1/places/${encodeURIComponent(rawId)}/universe`);
        if (!uRes.ok || !uRes.data?.universeId) {
          res.status(404).json({ error: "Could not find a Roblox universe for that Place ID." });
          return;
        }
        universeId = String(uRes.data.universeId);
      }
      const gRes = await safeFetchJson(`https://games.roblox.com/v1/games?universeIds=${encodeURIComponent(universeId)}`);
      const game = gRes.data?.data?.[0];
      if (!game) {
        res.status(404).json({ error: "Roblox experience not found." });
        return;
      }
      res.json({
        universeId,
        rootPlaceId: game.rootPlaceId,
        name: String(game.name || ""),
        description: String(game.description || "").slice(0, 600),
        creator: String(game.creator?.name || ""),
        playing: Number(game.playing || 0),
        visits: Number(game.visits || 0),
        favorites: Number(game.favoritedCount || 0),
        maxPlayers: Number(game.maxPlayers || 0),
        updated: String(game.updated || ""),
      });
    } catch {
      res.status(502).json({ error: "Couldn't reach Roblox API." });
    }
  });

  router.post("/roblox/publish", async (req: Request, res: Response) => {
    const apiKey = process.env.ROBLOX_API_KEY?.trim();
    if (!apiKey) {
      res.status(400).json({ error: "Add ROBLOX_API_KEY in Settings → Secrets to send live server messages." });
      return;
    }
    const universeId = String(req.body?.universeId || "").trim();
    const topic = String(req.body?.topic || "").trim().slice(0, 80);
    const message = String(req.body?.message || "").trim().slice(0, 1000);
    if (!/^\d{3,20}$/.test(universeId) || !/^[A-Za-z0-9_\-]{1,80}$/.test(topic) || !message) {
      res.status(400).json({ error: "Provide a valid numeric Universe ID, topic name, and message." });
      return;
    }
    try {
      const r = await safeFetchJson(
        `https://apis.roblox.com/cloud/v2/universes/${encodeURIComponent(universeId)}:publishMessage`,
        {
          method: "POST",
          headers: {
            "x-api-key": apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ topic, message }),
        }
      );
      if (!r.ok) {
        res.status(r.status).json({ error: r.data?.message || `Roblox Open Cloud error (HTTP ${r.status}).` });
        return;
      }
      res.json({ ok: true, topic, universeId });
    } catch {
      res.status(502).json({ error: "Couldn't reach Roblox Open Cloud." });
    }
  });

  // ── 8. GitHub (public lookup + optional GITHUB_TOKEN writes) ───────────
  router.get("/github/repo", async (req: Request, res: Response) => {
    const repo = String(req.query.repo || "").trim();
    if (!/^[A-Za-z0-9_.\-]{1,60}\/[A-Za-z0-9_.\-]{1,80}$/.test(repo)) {
      res.status(400).json({ error: "Enter a repo like owner/repo (e.g. facebook/react)." });
      return;
    }
    const token = process.env.GITHUB_TOKEN?.trim();
    const headers: Record<string, string> = {
      "User-Agent": "MochiCompanion/1.0",
      Accept: "application/vnd.github+json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    try {
      const meta = await safeFetchJson(`https://api.github.com/repos/${repo}`, { headers });
      if (!meta.ok) {
        res.status(meta.status).json({ error: meta.data?.message || `GitHub repo not found (HTTP ${meta.status}).` });
        return;
      }
      const resolvedRepo = String(meta.data?.full_name || repo);
      const issues = await safeFetchJson(
        `https://api.github.com/repos/${resolvedRepo}/issues?state=open&per_page=15`,
        { headers }
      );
      res.json({
        fullName: String(meta.data?.full_name || repo),
        description: String(meta.data?.description || ""),
        stars: Number(meta.data?.stargazers_count || 0),
        forks: Number(meta.data?.forks_count || 0),
        openIssues: Number(meta.data?.open_issues_count || 0),
        language: String(meta.data?.language || ""),
        htmlUrl: String(meta.data?.html_url || ""),
        issues: Array.isArray(issues.data)
          ? issues.data
              .filter((i: any) => i && !i.pull_request)
              .slice(0, 6)
              .map((i: any) => ({
                number: i.number,
                title: String(i.title || ""),
                user: String(i.user?.login || ""),
                url: String(i.html_url || ""),
              }))
          : [],
      });
    } catch {
      res.status(502).json({ error: "Couldn't reach GitHub API." });
    }
  });

  router.post("/github/issue", async (req: Request, res: Response) => {
    const token = process.env.GITHUB_TOKEN?.trim();
    if (!token) {
      res.status(400).json({ error: "Add GITHUB_TOKEN in Settings → Secrets to create issues." });
      return;
    }
    const repo = String(req.body?.repo || "").trim();
    const title = String(req.body?.title || "").trim().slice(0, 200);
    const body = String(req.body?.body || "").trim().slice(0, 4000);
    if (!/^[A-Za-z0-9_.\-]{1,60}\/[A-Za-z0-9_.\-]{1,80}$/.test(repo) || !title) {
      res.status(400).json({ error: "Provide a valid owner/repo and issue title." });
      return;
    }
    try {
      const r = await safeFetchJson(`https://api.github.com/repos/${repo}/issues`, {
        method: "POST",
        headers: {
          "User-Agent": "MochiCompanion/1.0",
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title, body }),
      });
      if (!r.ok) {
        res.status(r.status).json({ error: r.data?.message || `GitHub error (HTTP ${r.status}).` });
        return;
      }
      res.json({ ok: true, number: r.data?.number, url: r.data?.html_url });
    } catch {
      res.status(502).json({ error: "Couldn't reach GitHub API." });
    }
  });

  // ── 9. Telegram Bot API (TELEGRAM_BOT_TOKEN) ───────────────────────────
  router.get("/telegram/me", async (_req: Request, res: Response) => {
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!token) {
      res.status(400).json({ error: "Add TELEGRAM_BOT_TOKEN in Settings → Secrets." });
      return;
    }
    try {
      const [me, updates] = await Promise.all([
        safeFetchJson(`https://api.telegram.org/bot${token}/getMe`),
        safeFetchJson(`https://api.telegram.org/bot${token}/getUpdates?limit=8`),
      ]);
      if (!me.ok || !me.data?.ok) {
        res.status(401).json({ error: me.data?.description || "Invalid Telegram bot token." });
        return;
      }
      const msgs = Array.isArray(updates.data?.result)
        ? updates.data.result
            .map((u: any) => u.message || u.channel_post)
            .filter((m: any) => m && (m.text || m.caption))
            .slice(-8)
            .reverse()
            .map((m: any) => ({
              chatId: String(m.chat?.id || ""),
              from: String(m.from?.first_name || m.chat?.title || "Chat"),
              text: String(m.text || m.caption || ""),
              date: Number(m.date || 0),
            }))
        : [];
      res.json({
        bot: {
          username: String(me.data.result?.username || ""),
          firstName: String(me.data.result?.first_name || ""),
        },
        messages: msgs,
      });
    } catch {
      res.status(502).json({ error: "Couldn't reach Telegram Bot API." });
    }
  });

  router.post("/telegram/send", async (req: Request, res: Response) => {
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!token) {
      res.status(400).json({ error: "Add TELEGRAM_BOT_TOKEN in Settings → Secrets." });
      return;
    }
    const chatId = String(req.body?.chatId || "").trim();
    const text = String(req.body?.text || "").trim().slice(0, 4000);
    if (!/^-?\d{1,20}$|^@[A-Za-z0-9_]{4,40}$/.test(chatId) || !text) {
      res.status(400).json({ error: "Provide a valid numeric chat ID (or @channel) and message text." });
      return;
    }
    try {
      const r = await safeFetchJson(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
      if (!r.ok || !r.data?.ok) {
        res.status(400).json({ error: r.data?.description || "Telegram send failed." });
        return;
      }
      res.json({ ok: true, messageId: r.data.result?.message_id });
    } catch {
      res.status(502).json({ error: "Couldn't reach Telegram Bot API." });
    }
  });

  // ── 10. Higgsfield AI (HF_API_KEY_ID + HF_API_KEY_SECRET) ──────────────
  router.get("/higgsfield/status/:requestId", async (req: Request, res: Response) => {
    const keyId = process.env.HF_API_KEY_ID?.trim();
    const keySecret = process.env.HF_API_KEY_SECRET?.trim();
    if (!keyId || !keySecret) {
      res.status(400).json({ error: "Add HF_API_KEY_ID and HF_API_KEY_SECRET in Settings → Secrets." });
      return;
    }
    const requestId = String(req.params.requestId || "").trim();
    if (!/^[A-Za-z0-9_\-]{6,100}$/.test(requestId)) {
      res.status(400).json({ error: "Enter a valid Higgsfield Request ID." });
      return;
    }
    try {
      const r = await safeFetchJson(`https://api.higgsfield.ai/requests/${encodeURIComponent(requestId)}/status`, {
        headers: { Authorization: `Key ${keyId}:${keySecret}` },
      });
      if (!r.ok) {
        res.status(r.status).json({ error: r.data?.detail || `Higgsfield error (HTTP ${r.status}).` });
        return;
      }
      res.json(r.data);
    } catch {
      res.status(502).json({ error: "Couldn't reach Higgsfield API." });
    }
  });

  router.post("/higgsfield/generate", async (req: Request, res: Response) => {
    const keyId = process.env.HF_API_KEY_ID?.trim();
    const keySecret = process.env.HF_API_KEY_SECRET?.trim();
    if (!keyId || !keySecret) {
      res.status(400).json({ error: "Add HF_API_KEY_ID and HF_API_KEY_SECRET in Settings → Secrets." });
      return;
    }
    const modelPath = String(req.body?.modelPath || "").trim().replace(/^\/+/, "");
    const prompt = String(req.body?.prompt || "").trim().slice(0, 1500);
    if (!/^[A-Za-z0-9_\-/]{3,80}$/.test(modelPath) || modelPath.includes("..") || !prompt) {
      res.status(400).json({ error: "Provide a valid Higgsfield model path and prompt." });
      return;
    }
    try {
      const r = await safeFetchJson(`https://api.higgsfield.ai/${modelPath}`, {
        method: "POST",
        headers: {
          Authorization: `Key ${keyId}:${keySecret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt }),
      });
      if (!r.ok) {
        res.status(r.status).json({ error: r.data?.detail || `Higgsfield error (HTTP ${r.status}).` });
        return;
      }
      res.json(r.data);
    } catch {
      res.status(502).json({ error: "Couldn't reach Higgsfield API." });
    }
  });

  // ── 11. Discord Webhook (DISCORD_WEBHOOK_URL) ──────────────────────────
  router.post("/discord/send", async (req: Request, res: Response) => {
    const webhookUrl = process.env.DISCORD_WEBHOOK_URL?.trim();
    if (!webhookUrl) {
      res.status(400).json({ error: "Add DISCORD_WEBHOOK_URL in Settings → Secrets." });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(webhookUrl);
    } catch {
      res.status(400).json({ error: "Configured DISCORD_WEBHOOK_URL is invalid." });
      return;
    }
    if (
      parsed.protocol !== "https:" ||
      !(parsed.hostname === "discord.com" || parsed.hostname === "discordapp.com") ||
      !parsed.pathname.startsWith("/api/webhooks/")
    ) {
      res.status(400).json({ error: "DISCORD_WEBHOOK_URL must be an official https://discord.com/api/webhooks/ URL." });
      return;
    }
    const content = String(req.body?.content || "").trim().slice(0, 1900);
    if (!content) {
      res.status(400).json({ error: "Enter a message to post to Discord." });
      return;
    }
    try {
      const r = await safeFetchJson(parsed.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, username: "Mochi" }),
      });
      if (!r.ok && r.status !== 204) {
        res.status(r.status).json({ error: `Discord webhook returned HTTP ${r.status}.` });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(502).json({ error: "Couldn't reach Discord." });
    }
  });

  // ── 12. Slack Webhook (SLACK_WEBHOOK_URL) ──────────────────────────────
  router.post("/slack/send", async (req: Request, res: Response) => {
    const webhookUrl = process.env.SLACK_WEBHOOK_URL?.trim();
    if (!webhookUrl) {
      res.status(400).json({ error: "Add SLACK_WEBHOOK_URL in Settings → Secrets." });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(webhookUrl);
    } catch {
      res.status(400).json({ error: "Configured SLACK_WEBHOOK_URL is invalid." });
      return;
    }
    if (parsed.protocol !== "https:" || parsed.hostname !== "hooks.slack.com") {
      res.status(400).json({ error: "SLACK_WEBHOOK_URL must be an official https://hooks.slack.com/ URL." });
      return;
    }
    const text = String(req.body?.text || "").trim().slice(0, 3000);
    if (!text) {
      res.status(400).json({ error: "Enter a message to post to Slack." });
      return;
    }
    try {
      const r = await safeFetchJson(parsed.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!r.ok) {
        res.status(r.status).json({ error: `Slack webhook returned HTTP ${r.status}.` });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(502).json({ error: "Couldn't reach Slack." });
    }
  });

  // ── 13. Notion (NOTION_API_KEY) ────────────────────────────────────────
  router.get("/notion/search", async (req: Request, res: Response) => {
    const key = process.env.NOTION_API_KEY?.trim();
    if (!key) {
      res.status(400).json({ error: "Add NOTION_API_KEY in Settings → Secrets." });
      return;
    }
    const query = String(req.query.q || "").trim().slice(0, 120);
    try {
      const r = await safeFetchJson("https://api.notion.com/v1/search", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query, page_size: 10 }),
      });
      if (!r.ok) {
        res.status(r.status).json({ error: r.data?.message || `Notion error (HTTP ${r.status}).` });
        return;
      }
      const results = Array.isArray(r.data?.results) ? r.data.results : [];
      res.json({
        items: results.map((item: any) => {
          const titleProp = Object.values(item.properties || {}).find((p: any) => p?.type === "title") as any;
          const titleText =
            titleProp?.title?.map((t: any) => t?.plain_text || "").join("") ||
            item.title?.map((t: any) => t?.plain_text || "").join("") ||
            "Untitled";
          return {
            id: String(item.id || ""),
            type: String(item.object || "page"),
            title: titleText,
            url: String(item.url || ""),
          };
        }),
      });
    } catch {
      res.status(502).json({ error: "Couldn't reach Notion API." });
    }
  });

  // ── 14. Linear (LINEAR_API_KEY) ────────────────────────────────────────
  router.get("/linear/issues", async (_req: Request, res: Response) => {
    const key = process.env.LINEAR_API_KEY?.trim();
    if (!key) {
      res.status(400).json({ error: "Add LINEAR_API_KEY in Settings → Secrets." });
      return;
    }
    try {
      const r = await safeFetchJson("https://api.linear.app/graphql", {
        method: "POST",
        headers: {
          Authorization: key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: "{ issues(first: 10) { nodes { id identifier title state { name } url } } }",
        }),
      });
      if (!r.ok || r.data?.errors) {
        res.status(400).json({ error: r.data?.errors?.[0]?.message || `Linear error (HTTP ${r.status}).` });
        return;
      }
      res.json({
        issues: r.data?.data?.issues?.nodes || [],
      });
    } catch {
      res.status(502).json({ error: "Couldn't reach Linear API." });
    }
  });

  return router;
}
