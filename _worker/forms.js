/* AGIKS forms service.
   Takes the needs assessment and consulting inquiry from agiks.org/contact, and the
   Intelligence Support needs assessment from agiks.org/IntelSupport, and emails them to Ryan
   through Cloudflare Email Routing. Nothing is stored. The visitor's email goes in
   Reply-To, so a reply goes straight back to them.
   Setup and testing: see README.md beside this file. */

const ALLOWED_ORIGINS = ["https://agiks.org", "https://www.agiks.org"];
const KINDS = {
  needs: "Needs assessment",
  consulting: "Consulting inquiry",
  intel: "Intelligence Support needs assessment",
};
const PAGES = { needs: "agiks.org/contact", consulting: "agiks.org/contact", intel: "agiks.org/IntelSupport" };
const MAX_BODY = 32 * 1024;
const MAX_FIELDS = 40;
const MAX_VALUE = 5000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...cors },
  });
}

/* One line, no control characters: safe for a subject or a display name. */
function oneLine(s, max) {
  return String(s).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = ALLOWED_ORIGINS.includes(origin);
    const cors = allowed ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {};

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: { ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" },
      });
    }
    if (request.method !== "POST") return json({ ok: false, error: "Send the form with POST." }, 405, cors);
    if (!allowed) return json({ ok: false, error: "This form only works from agiks.org." }, 403, cors);

    if (env.LIMITER) {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.LIMITER.limit({ key: ip });
      if (!success) return json({ ok: false, error: "Too many messages. Try again in a minute." }, 429, cors);
    }

    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ ok: false, error: "That message is too long to send." }, 413, cors);
    let body;
    try { body = JSON.parse(raw); } catch { return json({ ok: false, error: "The form data couldn't be read." }, 400, cors); }

    /* Bots fill the hidden field or submit within seconds. Tell them it worked; send nothing. */
    if (body.website || !(Number(body.elapsed) >= 3000)) return json({ ok: true }, 200, cors);

    const kind = KINDS[body.kind];
    const fields = (Array.isArray(body.fields) ? body.fields : [])
      .slice(0, MAX_FIELDS)
      .filter((f) => Array.isArray(f) && f.length === 2 && f[1] !== "")
      .map(([q, a]) => [oneLine(q, 120), String(a).slice(0, MAX_VALUE).trim()]);
    const get = (q) => (fields.find((f) => f[0] === q) || [])[1] || "";
    const name = oneLine(get("Name"), 100);
    const org = oneLine(get("Organization"), 120);
    const email = oneLine(get("Email"), 254);
    if (!kind || !name || !org || !EMAIL.test(email)) {
      return json({ ok: false, error: "Name, organization and a valid email are needed." }, 400, cors);
    }

    const text = fields
      .map(([q, a]) => (a.includes("\n") || a.length > 90 ? `\n${q}:\n${a}\n` : `${q}: ${a}`))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim() + `\n\nSent from the ${kind.toLowerCase()} form at ${PAGES[body.kind]}. Reply to this email to answer ${name}.\n`;

    try {
      /* TO is the verified Email Routing destination that ryan@agiks.org forwards to. If the
         binding has a destination_address instead, leave TO unset and that address is used. */
      await env.EMAIL.send({
        from: { email: env.FROM || "forms@agiks.org", name: "AGIKS website" },
        to: env.TO || undefined,
        replyTo: { email, name },
        subject: oneLine(`${kind}: ${org}`, 180),
        text,
      });
    } catch (e) {
      console.error("send failed", e && e.code, e && e.message);
      return json({ ok: false, error: "The message couldn't be sent." }, 502, cors);
    }
    return json({ ok: true }, 200, cors);
  },
};
