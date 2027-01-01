# Automated tests: plan

## Goal

One command, `npm run test:e2e`, checks the main flows of Cahio in a few minutes, without an AI agent clicking, without paid AI calls and without touching the hosted Supabase project. The `qa` agent then only tests what is new or visual.

## Approach

Tests run on a full local copy of the system. Only the AI is replaced.

| Part | In tests |
|---|---|
| App | The real web app, on port 19474 (19473 stays for normal work, which uses the hosted project) |
| Database, sign-in, storage, realtime | Local Supabase in Docker (`supabase start`) |
| Edge Functions | The real ones, run locally (`supabase functions serve`) |
| OpenAI | A small local server that returns fixed answers |
| ElevenLabs | Not called: voice stays off |
| Camera and microphone | Chromium's built-in fake devices |

Why not fake the Edge Functions in the browser: the answer reaches the Board through the database and realtime messages sent by those functions. Faking them would skip the part most likely to break, including access rules between families.

**What these tests do not prove:** the quality of the AI's reading, voices, a real camera, Android TV remote control, app updates.

## Slices

Build and merge one slice at a time. Each is useful alone.

### Slice 1. Unit tests for the correction logic (no new dependency)

Node 22 runs the TypeScript files directly, as `scripts/build-web.sh` already does. Checked on 1 January 2027: `arithmetic.ts`, `intent.ts` and `spoken.ts` in `supabase/functions/_shared` load this way.

- Add `tests/unit/arithmetic.test.ts`, `intent.test.ts` and `spoken.test.ts`.
- Add the script `"test:unit": "node --experimental-strip-types --test tests/unit/*.test.ts"`.
- Cases for `expectedAnswer`: blank at the end, in the middle and at the start; `+ - × ÷`; decimal comma; `1 349` with a space; Arabic digits; no blank returns `null`; negative result returns `null`. Also `sameAnswer` and `ownCalculationSlip`.
- Cases for `quickIntent` and `exerciseRef`: the real phrases in French, English, Darija and Fusha.
- `verdict.ts` does not load in Node, because it imports `page.ts`, which uses `jsr:` and `npm:` imports. Leave it for slice 4, where it runs for real.

**Done when:** the tests pass in a few seconds, and breaking a rule on purpose makes one fail.

### Slice 2. Local backend (check first, this is the main risk)

- Run `npx supabase@<pinned version> start` and see whether all 29 migrations apply to an empty database. They were written to be run by hand in the SQL Editor, so some may assume existing data or settings.
- Watch `20261111100000_privacy.sql`: it uses `pg_cron`, `pg_net` and the vault.
- If an old migration fails, stop and report it. Do not edit a migration that already ran on the hosted project without the owner's decision.
- Run `supabase functions serve` with a separate env file, `supabase/functions/.env.test`, that contains only fake keys.

**Done when:** from an empty start, a parent can sign up and `pair-device` creates a code, all locally.

### Slice 3. Playwright and the first flows

- Add `@playwright/test` as a root dev dependency, `playwright.config.ts`, and tests in `tests/e2e`.
- `webServer` starts the app with the local Supabase address and key passed as environment variables, never written to `apps/mobile/.env`. Set `reuseExistingServer: false`, so that a server connected to the hosted project is never used.
- **Safety guard, written first:** the configuration refuses to start unless the Supabase address is `127.0.0.1`, and every test blocks requests to any host other than the local ones. Expo may keep an old address in its cache, so start it with `--clear` and let the guard catch a mistake.
- Use one browser context per role (Board, Camera, Parent), with French as the language. Find elements by role, label or visible text. Add a `testID` only where there is no other way.
- Each test creates its own family, so that tests do not depend on each other.

| Test | Checks |
|---|---|
| 1. Sign-up | Parent signs up, adds a child, reaches the parent space |
| 2. Pair the Board | Parent gets a code, the Board enters it and opens |
| 3. Pair the Camera | Same; a second Camera is refused with the right message |
| 4. Wrong code | Clear message, and the right code then works |
| 5. Remove a device | The removed device goes back to the start |
| 6. Two families | Family A cannot read family B's sessions or photos |

**Done when:** all six pass three times in a row.

### Slice 4. Photo and correction

- Replace the 13 fixed `https://api.openai.com` addresses in `supabase/functions` with one shared constant that reads `OPENAI_BASE_URL` and defaults to the real address. This is the only change to production code, and it must be deployed like any other function change.
- Add `tests/fake-openai.mjs`: a small Node server that recognises the request type (page reading, verdict check, moderation, transcription) and returns a fixed answer in the same format. An unknown request returns an error, so that a new AI call is noticed.
- Use drawn or generated pages as test photos. Do not commit photos of children's real notebooks.

| Test | Checks |
|---|---|
| 7. One exercise | Photo from the Camera, the Board shows the right and wrong lines |
| 8. Several exercises | Choice list, tap on one, its correction appears |
| 9. Unreadable page | The child is asked for a new photo |
| 10. AI fails | Clear message and the photo can be sent again; nothing stays frozen |
| 11. Daily limit | Kind message, and no request reaches the fake AI |
| 12. One phone | The phone takes the photo and then shows the correction |
| 13. Arabic | The Board loads right-to-left and the correction appears |

**Done when:** all pass three times in a row and the whole run takes under 5 minutes.

### Slice 5. Use it in the agent team

- `developer` runs `npm run test:unit` always, and the related e2e test when a flow changes. A bug fix in a covered flow comes with a test.
- `qa` reads the results and opens the browser only for what has no test or is visual.
- Later, if wanted: run everything on GitHub for each pull request.

## Files

About 10 new files: 3 unit tests, 1 configuration, 1 shared helper, 3 test files (family and pairing, access between families, photo), the fake AI server and the test env file. Changed: root `package.json`, `.gitignore`, and the Edge Functions that contain the OpenAI address.

## Things to watch

- `supabase/config.toml` allows 30 anonymous sign-ins per hour and 30 sign-ups per 5 minutes. Repeated runs can reach that. Raise the limits for local use only, and never push this configuration to the hosted project.
- The Board and Camera screens change often. Test what the person sees, not the internal structure.
- No fixed waiting times in tests: wait for a text or an element.
- Never use `--linked` or `supabase db push` in this work.

## Decisions

1. **Dependencies:** add `@playwright/test` and use the Supabase CLI through `npx` with a pinned version. **Approved by the owner on 1 January 2027.** Docker must be running.
2. **Small change to the Edge Functions** for `OPENAI_BASE_URL`. **Approved by the owner on 1 January 2027.** Behaviour stays the same when the variable is not set. Deploying it stays with the owner.
3. **If old migrations do not apply to an empty database:** create a starting schema for local use instead of editing them. **Open:** decide after slice 2.
