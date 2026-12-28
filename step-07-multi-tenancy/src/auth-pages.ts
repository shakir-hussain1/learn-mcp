// Minimal server-rendered HTML pages for OAuth sign-in and consent when
// Claude or ChatGPT opens the browser flow.

const STYLES = `
  body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; display: grid; place-items: center; min-height: 100vh; }
  main { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px; width: min(420px, 92vw); box-shadow: 0 4px 18px rgba(15,23,42,.06); }
  h1 { font-size: 20px; margin: 0 0 8px; }
  p { font-size: 14px; color: #475569; margin: 0 0 18px; line-height: 1.5; }
  label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
  input { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; margin-bottom: 14px; font-size: 14px; }
  button { width: 100%; padding: 10px 14px; border: 0; border-radius: 8px; background: #0f172a; color: #ffffff; font-weight: 600; cursor: pointer; font-size: 14px; }
  button.secondary { background: #e2e8f0; color: #0f172a; margin-top: 8px; }
  .msg { font-size: 13px; color: #b91c1c; margin-top: 12px; min-height: 18px; }
  .row { display: flex; justify-content: space-between; align-items: center; margin-top: 14px; font-size: 13px; }
  .link { background: none; color: #2563eb; border: 0; width: auto; padding: 0; font-weight: 500; cursor: pointer; text-decoration: underline; }
`;

export function renderLoginPage(): Response {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · Stockroom MCP</title><style>${STYLES}</style></head>
<body>
  <main>
    <h1 id="title">Sign in to Stockroom MCP</h1>
    <p>Sign in with your account to connect Claude or ChatGPT to your private Stockroom notes.</p>
    <form id="auth-form">
      <div id="name-wrap" style="display:none">
        <label for="name">Name</label>
        <input id="name" name="name" type="text" autocomplete="name" placeholder="Ali Khan" />
      </div>
      <label for="email">Email</label>
      <input id="email" name="email" type="email" required autocomplete="email" placeholder="you@company.com" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required minlength="8" autocomplete="current-password" placeholder="At least 8 characters" />
      <button type="submit" id="submit-btn">Sign in</button>
    </form>
    <div class="row">
      <span id="toggle-label">Need an account?</span>
      <button type="button" class="link" id="toggle-btn">Create one</button>
    </div>
    <div class="msg" id="msg" role="alert"></div>
  </main>
  <script>
    let mode = "signin";
    const form = document.getElementById("auth-form");
    const msg = document.getElementById("msg");
    const nameWrap = document.getElementById("name-wrap");
    const title = document.getElementById("title");
    const submitBtn = document.getElementById("submit-btn");
    const toggleLabel = document.getElementById("toggle-label");
    const toggleBtn = document.getElementById("toggle-btn");

    toggleBtn.addEventListener("click", () => {
      mode = mode === "signin" ? "signup" : "signin";
      const isUp = mode === "signup";
      nameWrap.style.display = isUp ? "block" : "none";
      title.textContent = isUp ? "Create Stockroom Account" : "Sign in to Stockroom MCP";
      submitBtn.textContent = isUp ? "Create account" : "Sign in";
      toggleLabel.textContent = isUp ? "Already have an account?" : "Need an account?";
      toggleBtn.textContent = isUp ? "Sign in" : "Create one";
      msg.textContent = "";
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      msg.textContent = "";
      const email = document.getElementById("email").value.trim();
      const password = document.getElementById("password").value;
      const name = document.getElementById("name").value.trim() || email.split("@")[0];
      const endpoint = mode === "signup" ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email";
      const payload = mode === "signup" ? { name, email, password } : { email, password };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        msg.textContent = data.message || "Authentication failed. Please check your credentials.";
        return;
      }
      const qs = window.location.search;
      window.location.href = qs.includes("client_id=") ? "/consent" + qs : "/";
    });
  </script>
</body>
</html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export function renderConsentPage(): Response {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Authorize Client · Stockroom MCP</title><style>${STYLES}</style></head>
<body>
  <main>
    <h1>Authorize Stockroom MCP Access</h1>
    <p>An AI client is requesting access to your Stockroom account notes. You can revoke this connection at any time.</p>
    <button type="button" id="allow-btn">Allow access</button>
    <button type="button" class="secondary" id="deny-btn">Deny</button>
    <div class="msg" id="msg" role="alert"></div>
  </main>
  <script>
    const msg = document.getElementById("msg");
    async function decide(accept) {
      msg.textContent = "";
      const params = new URLSearchParams(window.location.search);
      const res = await fetch("/api/auth/oauth2/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          accept,
          oauth_query: params.toString(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        msg.textContent = data.message || data.error_description || "Could not complete authorization. Please try signing in again.";
        return;
      }
      const nextUrl = data.url || data.redirectURI;
      if (nextUrl) {
        window.location.href = nextUrl;
      } else {
        msg.textContent = "No redirect URL returned by server.";
      }
    }
    document.getElementById("allow-btn").addEventListener("click", () => decide(true));
    document.getElementById("deny-btn").addEventListener("click", () => decide(false));
  </script>
</body>
</html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
