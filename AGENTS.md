<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Architecture decisions

## Three conversation tables stay separate (deliberately)

The codebase has three near-duplicate model pairs:

- `WhatsAppConversation` + `WhatsAppMessage`
- `WebsiteConversation` + `WebsiteMessage`
- `SocialConversation` + `SocialMessage` (Instagram + Facebook share this)

Adding a 5th channel today touches ~10–15 places (Prisma models, three list/detail/star/read/persona-reset endpoints, channel-flags helper, frontend tab list, types in several files, composite indexes per table).

**This is known and intentional.** A unified-table refactor (estimated 2–4 days dev + 1 day regression testing) was scoped and deferred in April 2026 because:

- No new channels were planned within 6 months
- Cross-channel features (unified per-lead timeline, org-wide unread counts) were not on the active roadmap

**Do the refactor when** any of the following triggers:

1. A client asks for an additional channel (SMS, Telegram, voice-as-inbox). Budget the refactor as part of that channel's delivery rather than doing it cold.
2. Cross-channel features move onto the roadmap (e.g., merging a single lead's WA + IG + Website conversations into one view).
3. Two or more conversation-area cleanup items want to touch the same code at once.

**Cheaper intermediate step, done (December 2026):** `src/lib/conversation-store.ts` is the inbox endpoints' only way into the three tables: which channel a request names and whether it is switched on (`requestedChannel`), the inbox list (`listConversations`, one function per table) and one conversation (`loadConversation`), and the star, read, persona-reset and "dealt with" writes. The routes under `src/app/api/conversations` name no table, except the staff reply and the take-over (`[id]/reply`, `[id]/handoff`), which are website-only by design. A new channel adds a branch to each function in the store; the webhooks and the chat handlers still write to their own tables.

## Production is netcup, not Hetzner

Two VPSes carry a checkout of this repo and only one of them matters.

- **Production: netcup** — `v2202609416356518198.megasrv.de` (89.58.45.110),
  app at `/home/deploy/call-assistant`, systemd unit `call-assistant.service`,
  served at <https://app.getkikai.com> (also still answers on
  <https://89-58-45-110.nip.io>, which old links and embeds use).
- **Retired: Hetzner** — `178.104.49.71` / `doai-vps` / ssh alias `kaia-vps`,
  stale copy at `/home/kaia/doai/call-assistant`. Nothing should deploy here.

The deploy workflow shipped to the Hetzner box for months after the app moved,
because it read its target from a repository secret and so the repo itself
never said which machine "production" meant. The host is now written in plain
text in `.github/workflows/deploy-netcup.yml`; keep it that way.

`call.doaisystems.co.uk` still resolves to the retired box, so it is not a
reliable way to check whether a change went out. Use `app.getkikai.com`.
`getkikai.com` and `www.getkikai.com` are the marketing site, hosted
elsewhere: not this app. `book.getkikai.com` is this app too, serving only
salons' public booking pages (`BOOKING_URL`, `src/lib/booking-host.ts`), and
so is every other `<slug>.getkikai.com`: each salon's own address
(`SALON_DOMAIN`, same file).
The web server in front of the app is Caddy, not nginx.

Full topology, secrets, and the schema-change policy: see "Deployment" in
README.md.
