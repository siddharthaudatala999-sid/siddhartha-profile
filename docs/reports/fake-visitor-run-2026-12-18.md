# Fake-Visitor Flow Testing Report — siddharthaudatala.com

> **Fail-Closed Honesty Disclaimer:** Synthetic visitor reactions measure **flow clarity, comprehension, trust signals, performance, and accessibility** — NEVER proof of real job offers, hiring conversion, or inbound demand. This PR is strictly **audit-only**: zero production bugs were silently fixed during this run. All findings are logged with stable IDs (`F-001`–`F-009`) for a dedicated follow-up polish PR.

- **Run Date (UTC):** `2026-12-18T19:28:00Z`
- **Target Live URL (Read-Only Pass):** `https://siddharthaudatala.com/`
- **Local Preview Build (Interactive & Exploratory Pass):** `http://127.0.0.1:4323` / `http://127.0.0.1:4324` (commit `28bfbd5`)
- **Build Parity (`index.html` SHA-256):** Live `1cbf4096c4d32209875d6415c9e52ff5eb374286db4a93e286006522441eb13c` === Local `1cbf4096c4d32209875d6415c9e52ff5eb374286db4a93e286006522441eb13c` (**IDENTICAL**)
- **Budget:** `$0` (100% open-source: Playwright, `@axe-core/playwright`, Vitest, pinned `@playwright/mcp@0.0.86` Apache-2.0)
- **Exploratory Scope:** Single run per persona (`single-run`) for **P1, P2, P4, P5** on Claude Sonnet (`@playwright/mcp@0.0.86`, OC-1 verified) + **1 cross-vendor visual P1 pass on Neon** (`isolation unverified` — host screenshot inspection, zero external navigation). **P3** and **P6** were evaluated via deterministic Playwright journeys only.

---

## 1. Executive Summary: Top 3 UX / Copy / Trust Friction Points

1. **`F-005` (HIGH · UI Bug · `LOCAL + LIVE` · Repeat across P1, P2, P4 & Neon):** **Overlapping garbled text in the `"Currently building"` header pill.** Adding a 4th item (`CovalenBridge`) to `currentlyBuilding` broke the 3-item CSS keyframe animation, causing `"Niyat"` to render directly on top of `"CovalenBridge"` (`"Currently building NiyætlenBridge"`) in the most prominent spot above the fold on both mobile and desktop.
2. **`F-002` (HIGH · Performance · `LOCAL + LIVE`):** **Mobile 4G LCP is `14.7s–14.8s` (budget `< 2.0s`).** The uploaded cover banner (`dist/_astro/cover.*.webp`) ships at **`2.7 MB`** (vs. our `≤ 40 KB` cover budget). Unthrottled desktop/broadband loads fast (`732 ms` live median), but mobile visitors on 4G wait ~15 seconds for the hero banner.
3. **`F-001` (HIGH · Recruiter Trust & SEO · `LOCAL + LIVE`):** **`public/resume.pdf` is still the 600-byte `"[MOCK] Resume coming soon"` placeholder.** Both Hiring Manager (P1) and Fast Recruiter (P4) flagged this as a major trust breaker, AND keeping this single `[MOCK]` file forces `ALLOW_MOCK=1` on Cloudflare Pages — which keeps **`X-Robots-Tag: noindex`** active across every page on `https://siddharthaudatala.com/` (`F-003`).

### Additional Logged Findings (for Polish PR)
- **`F-003` (HIGH · `LIVE`):** Production currently sends `X-Robots-Tag: noindex` (from `ALLOW_MOCK=1` while `resume.pdf` is `[MOCK]`), and live response header parity with `dist/_headers` requires a hotfix (detailed notes tracked privately in gitignored `.council/`).
- **`F-004` (MEDIUM · `LIVE`):** Live homepage loads 1 edge-injected off-origin analytics script (`static.cloudflareinsights.com/beacon.min.js`) outside our manual env-gated snippet; reconcile before tightening live CSP.
- **`F-006` (MEDIUM · `LOCAL` · `single-run` P2):** Cal.com booking iframe has no loading indicator when clicked (looks like a blank box if slow/blocked) and the `"Open in Cal.com ↗"` fallback tap target is small/low-contrast on mobile.
- **`F-007` (MEDIUM · `LOCAL` · `single-run` P1/P4):** Experience bullets lack quantified metrics (percentages, latency, scale); Skills chips sit under `#about` without a visible `"Skills"` subheading, causing fast recruiters (P4) to miss them; Mohawk College lacks dates.
- **`F-008` (LOW · `LOCAL` · `single-run` P1/P2/P4):** Headline `"Gen AI engineer building products people actually use"` feels generic compared to the crisp, candid copy in `Now` and case studies (and all 4 projects are `POC`/`Beta`).
- **`F-009` (LOW · `LOCAL` · `single-run` P5):** CovalenBridge case study phrasing `"A two-person company cannot afford one mistake"` could be tightened to `"A two-person team..."` to avoid implying incorporation.

---

## 2. 10-Second First-Impression Scorecard

| Viewport & Theme | Scope | Above-the-Fold Identity & CTAs | Visual & Copy Clarity | Primary 10-Second Friction | Score |
|---|---|---|---|---|---|
| **Mobile `375×667` (Light)** | `LOCAL` | Name, headline, `Toronto, Canada`, **Book a call**, **LinkedIn**, GitHub/Email icons, sticky nav, and `Now` card all visible above the fold | Clean typography, strong candid `Now` copy | `F-005` overlapping `"Currently building"` pill; `F-002` 2.7 MB cover on 4G | **7/10** *(9/10 once F-005 & F-002 fixed)* |
| **Mobile `375×667` (Dark)** | `LOCAL` | Identical fold hierarchy; dark `#818CF8` CTA with `#09090B` text passes WCAG AA cleanly; crisp sun toggle icon | High contrast, zero FOUC | Same `F-005` pill overlap & `F-002` cover weight | **7/10** |
| **Desktop `1440×900` (Light)** | `LOCAL` | Full header, CTAs, sticky nav, and entire `Now` strip visible with generous whitespace | Candid engineering tone (`"none has qualified yet, and I'm publishing that"`) | `F-005` pill overlap; generic headline (`F-008`); bison banner doesn't reinforce Gen AI positioning | **7.5/10** |
| **Desktop `1440×900` (Dark)** | `LOCAL` | Identical fold hierarchy; 0 axe violations; dark surfaces & borders crisp | Very polished Silicon Valley minimalism | Same `F-005` pill overlap & `F-008` headline | **7.5/10** |

---

## 3. Scripted Journey & Live-Site Verification Table

### A. Scripted Local Persona Journeys (`LOCAL`, `http://127.0.0.1:4323`, `workers=1`)

| Assertion / Check | Persona | Result | Notes |
|---|---|---|---|
| `MV-P1-HOW-I-BUILD` | P1 | **PASS** | Renders AI team + Debate → Consensus → Build → Review → Merge loop |
| `MV-P1-EXPERIENCE-OUTCOMES` | P1 | **PASS** | Renders `Tata Consultancy Services`, `Canada's largest bank`, Capital One, KPMG |
| `MV-P1-CASE-STUDIES` | P1 | **PASS** | CovalenBridge & Artha AI `<dialog>` open, show Problem/Approach/Learned/Next, close on Escape |
| `MV-P1-RESUME-PDF` | P1 | **EXPECTED FAIL (`F-001`)** | HTTP 200 valid PDF, but body is `"[MOCK] Resume coming soon"` (600 bytes) |
| `MV-P2-MOBILE-FOLD` | P2 | **PASS** | Hero + `Book a call` CTA fit cleanly within `375×667` |
| `MV-P2-STICKY-NAV` | P2 | **PASS** | Stays pinned at top; `aria-current="true"` updates on scroll |
| `MV-P2-BOOKING-PATH` | P2 | **PASS** | `Book a call` lands on `#contact`; 15-min facade expands on click (0KB initial load) |
| `MV-P3-NOW-FRESHNESS` | P3 | **PASS** | `Now` strip dated `2026-12-18` (fresh) |
| `MV-P3-FOUR-PROJECTS` | P3 | **PASS** | All 4 project cards & 16:9 posters load (`naturalWidth > 0`); GitHub link present |
| `MV-P3-TALK-TOPIC-HANDOFF` | P3 | **PASS** | `"Talk to me about this"` pre-selects `covalenbridge`; form submits cleanly in preview mode |
| `MV-P4-HEADLINE-LOCATION` | P4 | **PASS** | Name, headline, `Toronto, Canada` visible immediately |
| `MV-P4-EXPERIENCE-SKILLS` | P4 | **PASS** | Skills chips & reverse-chronological timeline present |
| `MV-P4-LINKEDIN-RESUME` | P4 | **PASS** | LinkedIn CTA & footer `/resume.pdf` link present |
| `MV-P5-ARTHA-DISCLAIMER` | P5 | **PASS** | `"Not financial advice"` present on card, dialog, route & OG; 0 return/profit claims |
| `MV-P5-COVALEN-CLAIMS` | P5 | **PASS** | 0 forbidden incorporation/certification/lab claims |
| `MV-P5-NO-PHONE-EMAIL-LEAK` | P5 | **PASS** | 0 phone numbers and 0 raw plaintext emails / `mailto:` in initial HTML |
| `MV-P6-KEYBOARD-JOURNEY` | P6 | **PASS** | Skip link (`#main`), theme toggle via Enter, dialog open/Escape/focus-return all pass |
| Local Mobile 4G + 4× CPU Perf (median of 3) | P2/P6 | **EXPECTED FAIL (`F-002`)** | **LCP `14,780 ms`** (< 2000ms budget), **CLS `0`**, **TBT `0 ms`** |

### B. Live Read-Only Verification (`LIVE`, `https://siddharthaudatala.com/`, `2026-12-18T19:28:00Z`)

> *Note: Live and local performance are separate columns and never conflated. Live vantage point: macOS Toronto residential broadband.*

| Check | Scope | Result / Observed Value |
|---|---|---|
| Read-only route guard canary (`/__readonly-canary__`) | `LIVE` | **PASS** (in-page `POST` aborted by `context.route`) |
| 13 Live Routes (`/`, 4× `/projects/<slug>/`, 5× `/og/*.png`, `/resume.pdf`, `/robots.txt`, `/sitemap.xml`) | `LIVE` | **13/13 HTTP 200** (`cf-cache-status`: `DYNAMIC` HTML, `REVALIDATED` PNG/PDF) |
| OG & Twitter Preview Meta Tags | `LIVE` | **PASS** (`summary_large_image`, `og:image` `https://siddharthaudatala.com/og/home.png?v=dc8de38be8`, canonical `https://siddharthaudatala.com/`) |
| `/admin/` & `/api/admin` Access Protection | `LIVE` | **PASS** (`302` → `crimson-firefly-86ec.cloudflareaccess.com` on both) |
| Live Console Errors (excluding own off-origin blocker) | `LIVE` | **0** |
| Live Unthrottled Perf (median of 3 cold contexts) | `LIVE` | **TTFB `109 ms`**, **LCP `732 ms`**, **CLS `0`** |
| Live Throttled Mobile 4G + 4× CPU (median of 3 cold contexts) | `LIVE` | **TTFB `150 ms`**, **LCP `14,740 ms`** (`F-002`), **CLS `0`** |
| Live `X-Robots-Tag` & Header Parity | `LIVE` | **`X-Robots-Tag: noindex` active** (`F-003`; header hotfix tracked in private `.council/`) |
| Off-Origin Requests Observed on Initial Load | `LIVE` | `1` (`static.cloudflareinsights.com/beacon.min.js`, `F-004`) |

---

## 4. Axe-core Accessibility Matrix (All Impacts, Zero-Violation Bar)

| Viewport | Light Mode Violations | Dark Mode Violations | Horizontal Overflow |
|---|---|---|---|
| `375×667` (Mobile LinkedIn) | **0** | **0** | None (`scrollWidth <= clientWidth`) |
| `768×1024` (Tablet) | **0** | **0** | None |
| `1280×800` (Laptop) | **0** | **0** | None |
| `1440×900` (Desktop) | **0** | **0** | None |

---

## 5. Verbatim Persona Reactions & Trust Objections (`single-run`)

### OC-1 Connector Isolation Verification
Every autonomous Claude CLI exploratory run executed in an empty temp cwd with `--strict-mcp-config`, `--tools ""`, `--allowedTools "mcp__playwright"`, dead-proxy egress block (`127.0.0.1:9`), and pinned `@playwright/mcp@0.0.86` (Apache-2.0) on cached Chromium. Temp logs were deleted only after `scripts/verify-oc1-log.mjs` returned `PASS`:

| Run | Model | Viewport | OC-1 Verdict | Tool Calls | Log SHA-256 |
|---|---|---|---|---|---|
| Dry run | Claude Sonnet | `1440×900` | **PASS** | 2 | `7101ef422d83699dbc77e5ad6d487532ced812955fdeee4b15dd1ee121288488` |
| P1 (Hiring Manager) | Claude Sonnet | `1440×900` | **PASS** | 10 | `65fd9405de6294a63e7818cffccc7718a1d6e2fed589c015bf5cf4aeeb4182e2` |
| P2 (Mobile CTO) | Claude Sonnet | `375×667` | **PASS** | 26 | `b82b0041fac7c1d3fbfd5a1eb15c0aba8461be2316dcbd8550be1b1a7b944411` |
| P4 (Fast Recruiter) | Claude Sonnet | `1440×900` | **PASS** | 6 | `171199bbe9a215a464e123287e1bd87063d3eacc40cbf92129243b04e215556c` |
| P5 (Risk/Compliance) | Claude Sonnet | `1440×900` | **PASS** | 8 | `a1eb46418fcd9b2ad88534b3a433c858e673996b6efcb3fdb3538baf7ae84ca5` |
| P1 (Cross-Vendor Visual) | Neon (Gemini) | `1440×900` & `375×667` | `isolation unverified` *(host screenshot review)* | — | — |

### Verbatim Highlights & Objections
- **P1 — Priya Nair (Skeptical Gen AI Hiring Manager, `single-run` · note: same-family Claude bias applies, cross-checked by Neon):**
  - *"Honest tone, but I can't tell what he does yet, and there's a visible bug in the status pill."* (`Currently building NiyatovalenBridge`)
  - *"The 'Now' card is unusually candid. It says 'Re-testing Artha AI's signals against a frozen sample; none has qualified yet, and I'm publishing that.' That reads as a cautious engineer, not a hype merchant."*
  - **Objections:** Placeholder `"[MOCK] Resume coming soon"` PDF; experience bullets have zero quantified metrics; `"Neon"` in How I Build is unexplained; all 4 projects are POC/private beta with no live user proof supporting `"products people actually use"`.
- **P2 — Marcus Chen (Startup Founder / CTO on Mobile `375×667`, `single-run`):**
  - *"In about 10 seconds I knew who this is and what they do... The primary button 'Book a call' is above the fold."*
  - **Objections:** Overlapping text in the `"Building"` pill; Cal.com embed lacks a loading indicator and `"Open in Cal.com ↗"` is a small grey tap target; horizontal scrolling on sticky nav has no visual hint; `"Email"` popover worked cleanly (`contact@siddharthaudatala.com` + `Open Mail` + `Copy`).
- **P4 — Elena Morales (Fast-Skimming Technical Recruiter, `single-run`):**
  - *"Toronto-based Gen AI engineer with roughly 5 years of relevant experience at TCS, Capital One and KPMG, which is a solid fit. I'd still hesitate to move them forward for three reasons: the broken pill, the missing Skills section [unheaded chips under About], and a resume PDF that looks like a stub. I would go to LinkedIn instead."*
- **P5 — Dr. Hannah Brooks (Risk & Compliance Reviewer, `single-run`):**
  - *"I found no blocking issues... 'Not financial advice': present on both [card and case study]. Return or profit promises: none found... Incorporation claims: none... Certification claims: none... Phone numbers and plaintext email: none exposed... Leftover [MOCK] placeholders [in DOM]: none."*
  - Minor wording note: `"A two-person company cannot afford one mistake"` could be softened to `"A two-person team..."` (`F-009`).

---

## 6. Remaining `[MOCK]` Checklist on Live `https://siddharthaudatala.com/`

| Source | Field / Path | Current Live Value | Action Needed |
|---|---|---|---|
| `src/content/profile.yaml` (Live DOM) | **0 fields remaining** | All 70 YAML `[MOCK]` strings have been replaced with real copy! | Done |
| `public/resume.pdf` | **1 file remaining (`F-001`)** | `"[MOCK] Resume coming soon"` (600 bytes) | Upload real phone-free PDF via `https://siddharthaudatala.com/admin/` (Resume PDF tab), then remove `ALLOW_MOCK=1` from Cloudflare Pages to clear `noindex` |

---

## 7. NOT TESTED (Explicit Scope Boundaries)
- Live `/api/contact` email delivery (`SEND_EMAIL` / Resend) — local preview runs with empty `env {}` (preview mode only), and live pass is strictly read-only.
- Live Cloudflare Turnstile challenge completion.
- Completing a real booking inside Cal.com (intentionally blocked by dead proxy locally and off-origin blocker on live so zero real calendar slots are booked).
- Inbound deliverability of `contact@siddharthaudatala.com` to personal Gmail.
- Real-device iOS/Android LinkedIn in-app WKWebView rendering.
