# AGIKS forms service

The needs assessment and consulting inquiry on agiks.org/contact, and the Intelligence Support
needs assessment on agiks.org/IntelSupport, post to this Cloudflare Worker, which emails each one to
ryan@agiks.org through Cloudflare Email Routing. Nothing is stored. The visitor's email goes in
Reply-To, so hitting reply answers them.

The `intel` kind was added after the Worker first went live. Until the running Worker has this
version of `forms.js`, it turns `intel` away without sending, and agiks.org/IntelSupport resends the
assessment as a consulting inquiry: it still arrives, under "Consulting inquiry: <company>".
Redeploy (step 1 below, Edit code) to get "Intelligence Support needs assessment: <company>".

Until the Worker is running at `https://forms.agiks.org/`, the forms fall back to opening the
visitor's own email app with their answers filled in.

GitHub Pages doesn't publish this folder (it starts with an underscore).

## What it needs

- Email Routing turned on for agiks.org, which it already is if ryan@agiks.org forwards to your
  Gmail through Cloudflare.
- The Gmail address that ryan@agiks.org forwards to, listed and verified under
  Email Routing > Destination addresses.

Sending to a verified destination address is free and doesn't count toward Cloudflare's sending
limits.

## Set it up in the Cloudflare dashboard

1. Workers & Pages > Create > Worker. Name it `agiks-forms`, deploy the starter, then
   Edit code, replace everything with `forms.js`, and deploy.
2. The Worker's Settings > Bindings > Add binding > Email Service. Variable name `EMAIL`.
3. Settings > Variables and secrets > Add: `FROM` = `forms@agiks.org`, and `TO` = the verified
   Gmail address.
4. Settings > Domains & Routes > Add > Custom domain: `forms.agiks.org`.

## Or with Wrangler

Put the verified Gmail address in `TO` in `wrangler.toml`, then:

```
cd _worker
npx wrangler deploy
```

## Test it

```
curl -s https://forms.agiks.org/ \
  -H 'Origin: https://agiks.org' -H 'Content-Type: application/json' \
  --data '{"kind":"consulting","elapsed":5000,"website":"","fields":[["Name","Test"],["Organization","AGIKS"],["Email","ryan@agiks.org"],["Project","Testing the form."]]}'
```

`{"ok":true}` and an email in your inbox means it works.

## Spam

A hidden field and a minimum fill time quietly drop most bots, and the optional rate limit in
`wrangler.toml` caps each IP address at 5 messages a minute. If spam gets through anyway, add
Cloudflare Turnstile to the forms.
