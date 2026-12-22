# Live scripture intelligence (v1.12.2 refinement)

Built on candidate `e9b32c5`. "Before" below is that commit, untouched.

## What may reach the screen by itself

`services/confidence.js` grades every detection. The Operator page acts only on `project`, through one function (`showSpoken`), and only while **Show named verses automatically** is on.

| Grade | When | What happens |
|---|---|---|
| `project` | One verse named outright, in current speech, not corrected, not an aside, and *given to the church*: an invitation ("turn with me to"), an introduction ("the Bible says in"), the reference said by itself, or the verse's own words after it. Or an instruction about the verse on screen, or reading straight on into the next verse. | Goes up, unless the screen changed after the words were heard |
| `queue` | Quotations, paraphrases, stories, AI finds, several references in one breath, references mentioned in passing | A card at once |
| `low` | Below `DIVERSE_QUEUE_CONFIDENCE` | Nothing |

While a sentence is still being said, three more words must follow the reference and none may take it back. A number that could still grow ("verse 2" → "verse 28") waits. A reference as the last thing said goes up when the sentence ends.

`test/spoken-gate.test.js` plays 133 sentences to the real detection route word by word: 96 that must not go up, with and without a verse on screen, and 37 that should. The rule was settled on the first two batches; the third (20 that must not show, 12 that should) was written afterwards and passed unchanged: 0 wrong, 12 of 12 shown.

## Causes of the reported failures

| Report | Cause | Change |
|---|---|---|
| Waits for the end of speech | The check of live words restarted with every new word, so it ran only when the preacher paused. Quotation and story matching were off for live words. | Steady checks every 350 ms, one at a time, newest words first. The whole sentence is used for quotations and stories. |
| No automatic projection | Removed earlier in v1.12.2 (`9aefc7c`) | Restored under the rule above |
| Voice next / previous | The same change made them queue-only. Commands at the end of what was being read were not recognised. | They join the same ordered queue as the buttons. Repeats in one breath add up. |
| Wording searches find nothing | Only near-exact KJV wording was matched. Misspellings, other editions' wording and all Bible events returned nothing. | `services/scriptureSearch.js` |
| Translation switching takes seconds | Reading the edition list counted every verse of every edition in one go, and nothing else was answered meanwhile. The page asks for it on opening and every 30 s. | Counted one edition at a time in between other work, and remembered until the text changes |
| Full passage takes minutes | For each verse an edition lacks, the same full count ran again; for editions not stored, each verse waited out the API and AI limits separately. | One indexed check. One outside attempt per passage. |

Found on the way, and closed:

- **Clear** ignored errors: if it failed, the page said the screen was empty while scripture was still on it. It now says the screen was not cleared.
- Two pushes sent close together could be applied in the wrong order. They are numbered now, and the newest stays.
- A push had no time limit: a server that never answered left the operator waiting without a word. Now 8 s, then an alert.
- `semver` 7.8.5 (optional, not in the shipped app's running code path) had a new moderate advisory; now 7.8.6.

There are no buttons called "Read passage" or "Read full text", and Di.Verse does not read aloud. The matching ones are **Full passage** (puts it on screen) and **Review full text** / **Review story** (read it on the card; the screen does not change). Each now says so when pointed at, rests while it works, and reports a failure on its card.

John 9:4 typed as "I must do the works of him that sent me while it is day" could not be made to fail on the untouched candidate here; it now has its own tests. Of 34 searches written for this check and seen by neither version, before found 20 and after 33.

## Measurements

`node scripts/qa/live-performance.js --db <copy of bible.db>`. A 389 MB database with 57 editions (the six on hand, duplicated), the server held to 40% of one core and 700 MB including file cache. Not the church's MacBook. Times in ms.

| | Before p50 / p95 / max | After p50 / p95 / max |
|---|---|---|
| **Just started** (3 starts each) | | |
| Start to answering | 6352 / 6400 / 6400 | 1257 / 1480 / 1480 |
| First reference | 6 / 9 / 9 | 203 / 212 / 212 |
| First wording search | 667 / 698 / 698 | **5283 / 5288 / 5288** |
| First live words | 191 / 197 / 197 | **3275 / 3797 / 3797** |
| **In use** | | |
| Reference | 1.6 / 4.6 / 69 | 1.3 / 4.0 / 64 |
| Wording or event search | 3.5 / 84 / 101 | 16 / 102 / 206 |
| Edition change, every edition | 1.5 / 5.6 / 70 | 1.5 / 5.1 / 73 |
| Next / previous, a different edition each time | 23 / 82 / 88 | 74 / 87 / 92 |
| Live words | 3.3 / 71 / 81 | 10 / 87 / 99 |
| Edition list | 770 / 910 / 910 | 1.5 / 51 / 51 |
| A reference while the edition list is read | **786 / 897 / 897** | 2.0 / 3.7 / 3.7 |
| Memory | 226 MB | 179 MB |

Before, the word index was built before Di.Verse answered anything. Now it answers first and builds in the background, so a wording search or live words in the first seconds wait for the rest of it: **over the 1 s target**, though sooner after launch in total (6.5 s against 7.0 s). References do not wait.

Ten verses from a book the edition lacks: 7394 → 6 ms, on the same terms.

In the browser (`test/browser/live-intelligence.js`, both pages slowed 4×, 300 words a minute): a verse named mid-sentence was on the projection about 1.0 s after it was named, of which 0.6 s is the three words that must follow; the John 6 passage was ready about 4 s before its sentence ended; spoken commands took 0.5 s (p50), 1.0 s at most.

## Not proven here

- A real microphone, Chrome's own recognition, Groq and Whisper with a real key, vMix and a projector. Recognition was simulated word by word.
- The owner's database and editions, and the MacBook itself. The command above measures both, on a copy.
- Next / previous is slower the first time in an edition (its chapters are read once).
