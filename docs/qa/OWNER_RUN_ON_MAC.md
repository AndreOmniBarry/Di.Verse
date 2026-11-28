# Running the v1.12.0 checks on your Mac

These commands only **read** your library: the catalogue check makes its own temporary copy. Your installed `bible.db` is never written to, and nothing is uploaded.

## 1. Get the integration candidate

From your Di.Verse project folder:

```bash
cd ~/Projects/Di.Verse-rewritten
git fetch origin
git switch integration/v1.12.0-rc1
npm ci
```

## 2. Full 57+ translation check

Use the library that holds your 57+ translations. **If it's the installed app's library:**

```bash
node scripts/qa-full-catalogue.js --source "$HOME/Library/Application Support/Di.Verse/db/bible.db"
```

**If it's the importer folder's library:**

```bash
node scripts/qa-full-catalogue.js --source "$HOME/Projects/Di.Verse-importer/db/bible.db"
```

It ends with `[Catalogue QA] PASSED` or `FAILED`. Then:

```bash
open qa-output/translation-manifest.md
open qa-output/voice-test-list.csv
```

The manifest contains translation coverage and counts, not Bible verse text. The voice-test list is for the per-edition microphone check. If the source changes while copying, close Di.Verse and run the command again.

## 3. Browser checks

These need the public-domain seed database in the project folder. Seeding writes only `db/bible.db` **inside this checkout**, never the installed app's library.

```bash
ls db/bible.db || npm run seed
npx playwright install chromium
for t in screen-guard listening translations setup-database regression sermon-virtualset; do node test/browser/$t.js || break; done
```

Run the full automated suite as well:

```bash
npm test
```

Record the pass, fail and skipped counts. The two catalogue-related spoken checks require the real 57+ edition library and should be run using step 2.

## 4. Build and physically test v1.12.0

Build installers from this exact integration branch:

```bash
npm run build:apps
```

Install and test the resulting **v1.12.0** app on the Mac and, where available, a Windows PC. Do not use the older v1.11.1 installer for v1.12 acceptance.

Follow:
- `docs/qa/VOICE_AND_HARDWARE_TEST_PLAN_V1_12.md` for live microphone, Whisper, edition switching, navigation cues and hardware.
- `docs/qa/V1_12_CHURCH_ROOM_TEST.md` for Sermon Notes, the Operator workflow, virtual-set profiles and vMix rendering.

The v1.12 church-room check should be rehearsed at 1920×1080 and, where the church setup supports it, 3840×2160. Record every result as Pass, Fail or Not tested. A cloud/browser screenshot is not a substitute for the real vMix and microphone checks.
