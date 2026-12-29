# Dashboard

Rules for working on the app's own code. The root `CLAUDE.md` covers how it fits into the
compose stack: the `image:` line, the service catalog, the socket proxy, container names.

- **API keys are auto-discovered, not configured.** The dashboard reads each service's own config file through the read-only `/discover/*` mounts. Resolution order is env var → discovered file → unconfigured. Discovery re-runs at runtime because on a clean install those files don't exist until each service's first boot — so a panel must recover on its own without a dashboard restart.
  - The formats differ per service and **Bazarr is not an \*arr**: `config.xml` for Sonarr/Radarr/Prowlarr, `config.ini` for Tautulli, `settings.json` for Seerr, and `config/config.yaml` — nested one level *inside* the config dir — for Bazarr, which is Python and never writes a `config.xml` at all. Grouping it with the \*arrs left that integration permanently `waiting` while telling users to start a Bazarr that was already running.
  - Bazarr stores an `apikey` under a dozen sections, including `radarr:` and `sonarr:` for the services it talks to. Its own key is `auth.apikey` specifically — a document-wide search for the first `apikey` will eventually hand back another service's credential.
- **Nothing may throw on missing configuration.** An unset key or a dead upstream degrades that one panel. One failed integration must never blank the page, and a failed refresh keeps the last good data on screen. Every widget route returns `Result<T>` — either the payload with `available: true`, or `{ available: false, reason, hint }`. Routes return 200 even when the upstream failed; the discriminant is how the UI decides what to render. Wrap source loads in `safely()` from `http.ts` rather than letting them reject.
- **A `hint` must name the actual fix.** `hintFor()` in `sources/transmission.ts` is the pattern: a rejected credential and an unreachable host need different advice, and a generic hint sends people looking in the wrong place.
- **`web/src/styles/nocturne.css` is a vendored design system** from the issue #48 handoff. Take colors, spacing, radii and shadows from its `var(--*)` tokens rather than hard-coding values. Inter and Phosphor icons are self-hosted on purpose — a self-hosted media stack may have no outbound internet, so don't "optimize" them back to a CDN.

**`launchUrl()` in `web/src/types.ts` is the single place that decides whether a service
link is drawn.** All four link sites (`Launcher`, `Sidebar`, `CommandSearch`, `Header`'s
Request button) go through it; don't reintroduce a bare `serviceUrl(service.port)` at a
call site. It suppresses a link in exactly two cases — no UI port, or an `optional`
service that is `absent` — and the narrowness is deliberate:

- Only services flagged `optional: true` in `services.ts` (today: `plex` and `jellyfin`,
  the two halves of the swap) lose their link when absent. **Don't flag a service compose
  always defines.** A catalog entry also goes `absent` when its container is merely
  *renamed*, and silently dropping a link that still works hides the mismatch instead of
  surfacing it. Verified against a real host running `plexms`/`transmission-vpn`.
- `absent` only counts when it was actually observed. `isMissing()` is the single
  predicate for that question, and the `stateKnown` prop that feeds it comes from the
  report's **`statesKnown`, not `reachable`** — the two differ and the difference is the
  whole point. A blip after a successful poll keeps the real states and only marks them
  stale (`reachable: false`, `statesKnown: true`); only the cold path, where nothing was
  ever observed, reports `statesKnown: false`. Keying off `reachable` made every hiccup
  briefly re-link every absent optional service.
- `down` still yields a URL: the container exists and the user may be about to start it.
- **A caller that needs "is this service really missing" must call `isMissing()`, not
  infer it from a null `launchUrl()`.** Those are different questions: `launchUrl` returns
  a URL for an absent *non*-optional service by design. `Header`'s Request button
  conflated them once already and rendered a live link to an uninstalled Seerr.

**The web workspace has tests** (`npm test --workspace=web`, `node --test` like the
server). Pure logic belongs outside `.tsx` files so it stays testable — `search.ts` was
split out of `CommandSearch.tsx` because anything importing the component tree reaches
`import.meta.glob` in `ServiceIcon`, which plain `node --test` cannot evaluate.
