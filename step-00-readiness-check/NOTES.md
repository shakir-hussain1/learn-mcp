# Step 00 notes: Are You Ready? Readiness Check

## Tool versions

- `node`: v24.24.0 (current Node 24 LTS, 24.22.1 or later)
- `npm`: 11.21.3
- `git`: 2.56.1.windows.2
- `npx cf`: 1.4.0

## Readiness checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Yes | — (test passed, skipped the reading) |
| 2. The terminal | Yes | — (test passed, skipped the reading) |
| 3. Reading TypeScript | Yes | — (test passed, skipped the reading) |
| 4. HTTP, JSON and APIs | Yes | — (test passed, skipped the reading) |
| 5. SQL basics | Yes | — (test passed, skipped the reading) |
| 6. Keeping secrets safe | Yes | `.gitignore` (lines 12–14); book 14.7 "Where does the key go?", Field guide F0, F1, 17.8 "Where do the secrets live?", F6 "Secrets" |
| 7. Working with Claude in a Claude project | Yes | Book 12.1, 12.3, 12.6, 12.8, 16.1; Anthropic's "Projects redesigned" and "Use skills in Claude" |

## Notes on checks 6 and 7

- **Check 6.** `.gitignore` keeps `.dev.vars` out of git with `.dev.vars`, `.dev.vars.*` and `!.dev.vars.example` (lines 12–14), so the example file is committed but real values never are. Locally the Worker reads `NEON_URL` from `.dev.vars`; in production the secret is set with `cf workers secrets update NEON_URL`, which I run in my own terminal so the key never enters the chat. If I pushed a real key to my public fork, the first thing to do is **rotate it** (create a new key and revoke the old one), then clean the repository history — deleting the commit isn't enough, because the fork is public and the key may already have been copied.
- **Check 7.** My Claude project has my local `learn-mcp` folder and my GitHub fork, with instructions telling Claude never to commit or push. Claude proposes a plan before acting, and I approve or refuse each command it asks to run. Starting `/build-mcp-server` answers "a remote server over HTTP" for a server Claude and ChatGPT reach over the internet, without editing files. I checked what permissions, folders and accounts Claude can actually use in the thread (an instruction is not a permission), and GitHub Desktop shows no commit I didn't make myself.

## Reflection

- What I learned: Node 24.24.0, npm 11.21.3, git 2.56.1 and `cf` 1.4.0 are ready, and in this project secrets stay in `.dev.vars` locally and `cf workers secrets` in production while Claude never commits.
- What was hard, and how I got past it: Understanding the `.gitignore` exception lines (`!.dev.vars.example`) and why a leaked key in a public fork must be rotated before the commit is cleaned; I checked the exact lines and the step's answers instead of guessing.
- What I will learn next on my own: How a remote MCP server exposes tools over Streamable HTTP at `/mcp`, and how the Cloudflare CLI deploys a Worker, in Step 01.
