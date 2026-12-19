# Security scan, 19 December 2026

The app was called AeroLog and lived at `https://rounakzeon.github.io/aerolog/` when these scans ran. Later the same day it was renamed StubAtlas and moved to `https://rounakzeon.github.io/stubatlas/`; the commands at the end use the new address.

This report covers which free scans were run, on what, what they found, what was fixed, and what
stays the way it is and why. Every tool here is free, and each scan can be run again with the
commands at the end.

## Summary

- **No high or critical findings.**
- **Fixed (3):**
  1. Some regexes took quadratic time on crafted text. An email or file built for this could freeze the
     tab during a scan.
  2. A date formatter could pass text other than a date into the page.
  3. The app's policy did not limit where forms may post.
- **Stays (explained below):**
  - Headers that GitHub Pages cannot send: a header CSP, `X-Frame-Options` and `X-Content-Type-Options`.
  - Four moderate npm advisories in build-time tooling.
  - Scanner warnings that are false positives.
- **Not run here:** OWASP ZAP. It could not be downloaded in the environment used for this scan (its
  network blocks the download hosts). The free command to run it yourself is at the end.

## Tools and targets

| Tool | Version | Kind | Target |
|------|---------|------|--------|
| Wapiti | 3.3.8 | Dynamic (passive modules only) | Live site, `https://rounakzeon.github.io/aerolog/` |
| Wapiti | 3.3.8 | Dynamic (active and passive modules) | Local production build served by `vite preview` (`http://localhost:4173/`) |
| njsscan | 1.0.2 (semgrep 1.172.0 engine) | Static | The app's TypeScript compiled to JavaScript, plus its HTML pages |
| ESLint with eslint-plugin-no-unsanitized | 9.39.5 / 4.1.5 (@typescript-eslint/parser 8.76.0) | Static: HTML injection sinks | `src/` |
| recheck | 4.6.2 | Static: regular-expression denial of service (ReDoS) | All 316 regexes in `src/` (tests excluded) |
| npm audit | npm 10.9.9, Node 22.23.5 | Dependencies | `package-lock.json` |

**Live scan.** Only passive Wapiti modules ran against the live site, so the scan sent ordinary page
requests and no attack traffic:
- `cookieflags`, `csp`, `http_headers`, `https_redirect`
- `inconsistent_redirection`, `information_disclosure`, `stacktrace_disclosure`, `unsecure_password`

The live site was still the version from before this phase's changes. Its headers come from GitHub
Pages, and the code does not change them.

**Local scan.** The active modules ran against the local build only:
- injection: `exec`, `file`, `sql`, `xss`, `permanentxss`, `crlf`
- other attacks: `redirect`, `upload`, `csrf`, `methods`, `backup`, `htaccess`
- the passive modules above

Three modules were left out:
- `ssrf` and `xxe` send data to Wapiti's external callback servers.
- `ssl` means nothing over local http.

## Findings

| # | Finding | Found by | Severity | Status |
|---|---------|----------|----------|--------|
| 1 | Quadratic-time regexes reachable from email and file content | recheck, njsscan `regex_dos` | Medium | Fixed |
| 2 | `formatDateShort` passed text other than a date into HTML | ESLint no-unsanitized, then a manual check | Low | Fixed |
| 3 | `form-action` missing from the app's Content-Security-Policy | Manual review of the policy | Low | Fixed |
| 4 | No CSP header, no `X-Frame-Options`, no `X-Content-Type-Options` | Wapiti `csp`, `http_headers` | Low | Stays: GitHub Pages cannot send them |
| 5 | 4 moderate npm advisories (`glob`, `minimatch`) | npm audit | Low | Stays: build-time only |
| 6 | `Math.random`, string compares, a URL constant | njsscan | Informational | False positives |
| 7 | `DELETE` and `PATCH` answered with 404 | Wapiti `methods` (local only) | Informational | Not applicable to GitHub Pages |

### 1. Regexes with quadratic time (fixed)

recheck flagged 31 of the 316 regexes: 19 as quadratic, 2 that it could not decide, and 10 built at run
time. Each was timed in V8 on its attack string, and then through the parser entry points, on crafted
inputs of 50–100 KB. Anyone can email the user, so email and attachment text is untrusted.

Three were slow on that kind of input:

- **`looksLikeHtml`.** This check runs on every email body and saved file. It took 0.37 s on 67 KB of
  unclosed tags, and the time grows with the square of the size.
- **The `Subject:` lookup.** This runs on pasted text, saved `.txt` and `.html` files, and `.eml` files
  that have no headers. It took 1.1 s on 50 KB of blank lines.
- **The PDF page-text clean-up,** on long runs of spaces.

What changed:
- The two regexes were rewritten so that they run in linear time. The `Subject:` lookup had three
  copies, and one shared `subjectLine()` now replaces them.
- The PDF clean-up is now a plain loop (`trimLineEnds`). A lookbehind regex would also have worked,
  but it does not parse in Safari before 16.4.
- recheck now rates both rewritten regexes as safe (linear).
- Tests in `src/parsers/htmlText.test.ts` and `src/services/fileImport.test.ts` keep each case under
  1.5 s on 100–200 KB inputs. Each now takes a few milliseconds.

The other flagged regexes need no change, because none of them sees long untrusted input:
- Most run on text that has already been normalised (`normalizeText` collapses runs of spaces and drops
  blank lines) or on short fixed fields: the boarding-pass flight number, airport and airline catalog
  names, and the sign-in code's own base64. Measured through the parser entry points on 50 KB crafted
  inputs, each took 18 ms or less.
- The 10 regexes built at run time come from the app's own constants, or, for the MIME boundary, from
  email text passed through `escapeRegExp`. They were timed through the same entry points.

Worst case before the fix: a frozen tab during a scan the user started. No data was exposed.

### 2. Date text in HTML (fixed)

ESLint found 22 places that assign `innerHTML`: 19 in `main.ts`, 2 in `worldMap.ts` and 1 in
`autocomplete.ts`. Each interpolated value was checked by hand:
- Text from emails, files, Google and the user goes through `escapeHtml`.
- The values that are not escaped are app constants, numbers, colours the app computes
  (`hashColorForCode`), and dates.

`formatDateShort` returned anything that was not an ISO date unchanged, and its result goes into HTML
without escaping. No input could reach that path today: stored and restored flights pass
`validateFlightRecord`, which requires `YYYY-MM-DD`, and the email parser only produces checked ISO
dates. It now returns `—` for anything that is not an ISO date (test in
`src/utils/flightMath.test.ts`). The CSP would also have stopped injected markup from running script,
because inline scripts and event handlers are not allowed.

### 3. `form-action` (fixed)

`form-action` is one of the directives that does not fall back to `default-src`. The app's policy now
sets `form-action 'none'`, so a form injected into the page cannot post data anywhere. The app's one
form (add a flight) is handled in JavaScript and never submits. A browser check confirmed it still
adds a flight with no policy errors. `src/legal/sitePages.test.ts` now checks that every page sets
`form-action 'none'` and blocks plugins.

### 4. Headers GitHub Pages cannot send (stays)

GitHub Pages does not let a site set its own response headers. It does send
`Strict-Transport-Security: max-age=31556952` and serves the site over HTTPS only.

- **CSP.** Every page sets its policy in a `<meta http-equiv="Content-Security-Policy">` tag: the app,
  the sign-in callback, the privacy policy, the terms and the root home page. Wapiti's `csp` module
  reads only the header, so it reports the policy as missing.
  - The app's policy allows scripts only from the site itself, the Google sign-in client and one
    inline script allowed by its hash. There is no `'unsafe-inline'` or `'unsafe-eval'` for scripts.
    It also sets `object-src 'none'`, `base-uri 'self'` and `form-action 'none'`, and limits
    `connect-src` to Google's APIs and the two catalog hosts.
  - Styles keep `'unsafe-inline'`, because D3 and the app set `style` attributes.
  - The build fails if an inline script or style is not covered by its page's policy (the
    `cspHashCheck` plugin in `vite.config.ts`).
  - A policy in a meta tag cannot use `frame-ancestors`, `report-uri` or `sandbox`.
- **Clickjacking** (`X-Frame-Options` or `frame-ancestors`). Neither can be set on GitHub Pages. The
  risk is limited: current Chrome, Firefox and Safari give a framed page its own partitioned storage,
  so a site that frames AeroLog shows an empty copy, not the user's flights. No script-based frame
  guard was added: header-based scanners would still report the missing header, and the real fix is
  the header.
- **`X-Content-Type-Options: nosniff`.** GitHub Pages serves these static files with correct content
  types, and the site never serves anything a user uploaded.

**Upgrade path at no cost.** A static host that reads a `_headers` file, such as Cloudflare Pages, can
send all three: `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff` and the CSP as a header.
Check the host's current free-plan limits before moving.

### 5. npm audit (stays)

All 4 moderate advisories are in `glob` and `minimatch`:
- GHSA-3g3m-2fjr-6pw4 and GHSA-c6wh-w8c3-cv3g (`glob`)
- GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 (`minimatch`)

They come in through `vite-plugin-pwa` 2.0.0 → `workbox-build` 7.4.1, which uses `glob` 11.1.0 and
`minimatch` 10.2.6, and through `ejs` → `jake` → `filelist` → `minimatch` 5.1.9.

These packages run only while the site is built, where they match the project's own file patterns;
none of them is in the code sent to browsers. `npm audit --omit=dev` lists them too, because
`vite-plugin-pwa` is under `dependencies`. The only fix npm offers is a downgrade to `vite-plugin-pwa`
1.1.0, which it marks as a breaking change. No change was made; check again when `vite-plugin-pwa`
releases an update.

There are no high or critical advisories.

### 6. njsscan warnings (false positives)

njsscan reported no ERROR-level findings. Its warnings:

- **Insecure random generator (4).** `Math.random` makes the ids of flight records and scan rows,
  which are not secrets. The values that must be unguessable use `crypto.getRandomValues`: the sign-in
  `state` (`createState` in `src/auth/oauthCore.ts`) and each encryption IV (`src/storage/vault.ts`).
- **Timing attack (3).** These are comparisons of the map animation's replay token
  (`src/map/worldMap.ts`), which is not a secret.
- **Username (1).** The flagged line is the constant URL of Google's user-info endpoint.
- **Regex DoS (33 matches).** Covered in finding 1.
- Two rules for server code (`express_xss`, `node_ssrf`) timed out on `main.js`. They look for
  Express and Node server code, and this app has none.

### 7. HTTP methods (not applicable)

`vite preview` answers `DELETE` and `PATCH` with 404. That is the local preview server, not GitHub
Pages.

None of the active modules found anything: no injection, no file inclusion, no open redirect, no
CSRF. The site has no server code and no forms that submit to a server.

## Measures in place

These are relevant to Google's data-access review:

- **No server.** AeroLog runs entirely in the browser. Gmail and Drive data goes from Google's APIs
  straight to the user's browser and is never sent to, or kept on, a server run by the developer.
- **Least-privilege scopes.** Gmail access is read-only. Drive access is limited to the app's own
  hidden folder (`drive.appdata`), used for backups.
- **Encrypted at rest on the device.** Flights, settings, the Gmail scan cache, the tab's Google
  tokens and the sign-in redirect reply are stored sealed:
  - AES-GCM 256 with a fresh IV for each value.
  - One non-extractable key per browser profile, kept in IndexedDB.

  This stops casual reading of the storage files: a search of the disk, a sync or backup tool, or a
  storage viewer finds sealed text, not tokens or flight details. It is not strong protection against
  someone who copies the whole browser profile, because the browser keeps the key in the same profile.
  It does not protect against code running inside the page; that is the CSP's job.
- **Tokens only last for the tab.** Google tokens are kept in the tab's `sessionStorage` (sealed), so
  they end when the tab closes.
- **Content-Security-Policy** on every page, as described in finding 4, enforced at build time.

## Running the scans again

```bash
npm audit
```

```bash
pip install wapiti3
```

```bash
wapiti -u https://rounakzeon.github.io/stubatlas/ --scope folder -d 2 -m cookieflags,csp,http_headers,https_redirect,inconsistent_redirection,information_disclosure,stacktrace_disclosure,unsecure_password -f json -o wapiti-live.json
```

OWASP ZAP baseline scan. It is free, needs Docker, and is passive by default:

```bash
docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://rounakzeon.github.io/stubatlas/
```

ZAP should report the same header warnings as finding 4 (CSP header, anti-clickjacking header,
`X-Content-Type-Options`). They are expected on GitHub Pages, for the reasons given there.

The ReDoS and date checks run with every `npm test`.
