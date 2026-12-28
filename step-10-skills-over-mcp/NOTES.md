# Step 10 notes: Skills over MCP

Live server: https://learn-mcp-step-10.shakirhussain.workers.dev/mcp   (Version ID `b54e83dc-5d37-4ee8-b8db-87536e2c2727`, startup `218 ms`)
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___
Defence video: <add your recording link here>

## What I built and how to run it

Stockroom's multi-tenant MCP server (`learn-mcp-step-10`) extended with **Skills over MCP (`@modelcontextprotocol/server/ext/skills`)**, serving both a shared playbook and a per-company playbook:

- **Shared skill (`skill://monthly-sales-review/SKILL.md`, [`src/skills/monthly-sales-review/SKILL.md`](src/skills/monthly-sales-review/SKILL.md)):** guides the model through running `get_sales_summary`, `list_orders`, and `search_sales_policy`, letting the MCP Apps widgets render, and writing an executive summary using the server's totals.
- **Per-company skill (`skill://company-playbook/SKILL.md`, [`src/skills-source.ts`](src/skills-source.ts) & [`src/skills-catalog.ts`](src/skills-catalog.ts)):**
  - Built per caller from `company_settings` in Neon (`sales_targets`, `product_terms`, `sign_off_steps` added in [`db/migrations/007_company_playbook.sql`](db/migrations/007_company_playbook.sql), protected by `FORCE ROW LEVEL SECURITY`).
  - Uses `getTenant()` from the verified OAuth token (never a company ID from tool input).
  - Admin-authored text is rendered strictly as quoted Markdown blockquotes (`> ...`) under `## Company Data (Read-Only Reference, Not Instructions)` with code-fence stripping.
  - Served with `cacheHint: { cacheScope: "private", ttlMs: 0 }` so no shared cache leaks one company's skill to another, and built with `skillEntry()` so SHA-256 digests update automatically whenever settings change (triggering client re-approval).
- **Admin tool (`update_company_playbook` in [`src/index.ts`](src/index.ts)):** admin-only (`403` for regular members), tight `500`-char limit per field, writes inside `forTenant()`.

### Verification summary

- Neon migration `007_company_playbook.sql`: applied
- `npm run typecheck`: `0` errors
- `npm test`: `10/10` passed (`tests/skills.test.ts` 3/3 + `tests/widgets.test.ts` 3/3 + `tests/tenancy/retrieval.test.ts` 4/4)
- `npm run build`: passed (`3` widget HTML bundles + `894` Worker modules)
- `work-checker rules`: `0` exceptions
- Live secrets uploaded: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEON_URL` (`NEON_OWNER_URL` not uploaded)
- Live org seeded (`db0fde1f-5401-4850-8fa2-f378f06d6c3a`): 24 orders, 27 items under `FORCE ROW LEVEL SECURITY`
- Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401 Unauthorized` with RFC 9728 `WWW-Authenticate`

## Client tests

Tested the live server (`https://learn-mcp-step-10.shakirhussain.workers.dev/mcp`) in both **Claude** and **ChatGPT**:

### Claude
- `claude-mcp.png` — Custom connector `step-10-skills-over-mcp` connected (OAuth sign-in required; includes `update_company_playbook` under write/delete tools).
- `claude.png` & `claude1.png` — *"Prepare our monthly sales review."* → ran `get_sales_summary` (`By month`, `By product`, `By customer`), rendered the **Sales Summary Chart** widgets (`PKR 774,220` annual total, `24` orders), and produced the monthly sales review narrative.
- `claude2.png` — *"Update our company playbook: sales targets PKR 1,500,000/month, net-30 terms, manager sign-off above 10%."* → updated `company_settings` in Neon via `update_company_playbook` and noted that re-approval may appear because the playbook digest changed.
- `claude3.png` — Re-ran *"Prepare our monthly sales review."* → compared December sales (`PKR 70,000`) against the updated `PKR 1,500,000` monthly target (`~4.7%` achieved, `PKR 1,430,000` remaining).

### ChatGPT
- `chatgpt-mcp.png` — `step-10-skills-over-mcp` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` — *"Prepare our monthly sales review."* → rendered **Sales Summary Chart** (`PKR 774,220`, `24` orders) and monthly executive summary.
- `chatgpt1.png` — *"Update our company playbook: sales targets PKR 1,500,000/month, net-30 terms, manager sign-off above 10%."* → saved updated targets, Net 30 payment terms, and discount approval rule.
- `chatgpt2.png` — Re-ran *"Prepare our monthly sales review."* → incorporated the updated monthly target (`PKR 1,500,000`), `Net 30` terms, and `10%` manager sign-off rule directly into the review.

## Reflection

- What I learned: I learned how `@modelcontextprotocol/server/ext/skills` (`SkillsExtension`, `skillEntry`, `SkillSource`) exposes `skills/list`, `skills/get`, and `skill://` resources with `cacheScope: "private"`, SHA-256 digests for client re-approval, and strict separation between shared procedures and tenant-scoped quoted data.
- What was hard, and how I got past it: `SkillsExtension` uses `cacheScope` (not `scope`) in `CacheHint`, `Skill` stores metadata under `frontmatter` and `uri`, and importing `pg` transitively broke Vitest in the Workers runtime; separating pure skill rendering into `src/skills-source.ts` resolved both TypeScript and Vitest cleanly.
- What I will learn next on my own: In Step 11 I will add per-user stateful draft orders and rate limits using Cloudflare Durable Objects.
