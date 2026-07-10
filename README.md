# Claudender — landing site

Marketing and docs site for [Claudender](https://github.com/git-df-scott/claudender), the MCP server that gives Claude a precise, persistent memory for date-bound facts.

Built with Next.js (App Router) + React 19. The hero demo runs the **actual** `resolveStatus` boundary-day logic from the server (`lib/status.ts` is a verbatim port of the server's `src/dates.ts`), so the interactive timeline can't disagree with the real tool.

## Deploy to Vercel (one click)

The Vercel API couldn't create a project from the connector, but Vercel's own **Import** flow can:

1. Go to <https://vercel.com/new>.
2. Import this repository.
3. Framework preset auto-detects as **Next.js** — no settings to change. Click **Deploy**.

That's it; there are no environment variables or build tweaks. The production URL will be `claudender.vercel.app` (or whatever project name you pick).

## Local development

```sh
npm install
npm run dev     # http://localhost:3000
npm run build   # production build
npm run start   # serve the production build
```

## Structure

| Path | What |
|---|---|
| `app/page.tsx` | The whole page: hero, problem, tools, boundary logic, install, closer. |
| `app/BoundaryDemo.tsx` | Interactive drag-to-resolve timeline (client component). |
| `app/CopyButton.tsx` | Copy-to-clipboard for the install snippets. |
| `app/globals.css` | The full design system — the palette is the fact state machine (future / active / past). |
| `lib/status.ts` | Boundary-day logic, ported verbatim from the Claudender server. |
| `lib/content.ts` | Tool list, boundary rules, demo facts, install snippets. |
