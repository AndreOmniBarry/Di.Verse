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
- `semver` 7.8.5 (optional, not in the packaged app) had a new moderate advisory; now 7.8.6.

There are no buttons called "Read passage" or "Read full text", and Di.Verse does not read aloud. The matching ones are **Full passage** (puts it on screen) and **Review full text** / **Review story** (read it on the card; the screen does not change). Each now says so when pointed at, rests while it works, and reports a failure on its card.

John 9:4 typed as "I must do the works of him that sent me while it is day" could not be made to fail on the untouched candidate here; it now has its own tests. Of 34 searches written for this check and seen by neither version, before found 20 and after 33.

## Search indexes

Finding a verse from its words needs indexes that take seconds to build on a small laptop. No request builds one or waits for one.

- **Kept between starts** in `cache/search-v1` in the data folder, never in `bible.db`: the quotation index, the word index, and the phrases of the twelve editions used last. The folder can be deleted at any time.
- **Used only if they match.** Each start reads the stored text and compares its fingerprint; a file is also refused if it was made by another version or its checksum is wrong. An import, removal or restore while running drops the affected index at once and builds it again in the background. Files appear under their final name only when complete; a disk that is full or read-only means indexes in memory.
- **They only point.** Wording is always read from the Bible and compared again before it is returned, so an old index cannot put old words on a screen.
- **Before they are ready** the Bible is read directly, a book at a time, and scored the same way. It does not guess at misspelt words; the answer is marked `partial`, and a search that found nothing asks again by itself. `GET /api/search/status` reports readiness.
- Over 1,574 live requests asked without and then with the indexes (gate sentences and verse fragments), nothing was shown without them that they would not show; 25 answers were more cautious. `test/first-words.test.js` keeps a smaller version of this.
- Building waits while someone's search is being read, for a second at most.

Next and Previous listed every chapter of an edition at its first step. They now look up only the chapters on either side; 338,865 steps in 57 editions gave the same result as before.

## Measurements

`node scripts/qa/live-performance.js --db <bible.db>`. It works on a copy, and prints the database's checksum and edition count.

**This is not the church's database or MacBook.** It is a 379 MB database of 57 editions made by duplicating the six on hand (`4e4e7e7c331fbe35`). "Held back" is a server limited to 40% of one core and 700 MB; the limit pauses it 60 ms at a time, so figures near 100 ms are mostly those pauses. Before is `7c1c214`. Times in ms, p50 / p95 / max; cold rows are 3 starts each, a new process every time.

| | Before, held back | After, held back | After, full speed |
|---|---|---|---|
| **Very first start, no index on disk** | | | |
| Reference | 211 / 299 / 299 | 103 / 186 / 186 | 4 / 5 / 5 |
| Wording search, KJV | 4297 / 4390 / 4390 | **491 / 575 / 575** | 89 / 90 / 90 |
| Wording search, another edition | 4594 / 4599 / 4599 | **594 / 608 / 608** | 111 / 134 / 134 |
| Named verse heard | 3021 / 3617 / 3617 | **120 / 189 / 189** | 25 / 27 / 27 |
| Quotation heard | 3018 / 3509 / 3509 | **485 / 587 / 587** | 123 / 133 / 133 |
| Next verse | 287 / 303 / 303 | 112 / 118 / 118 | 9 / 43 / 43 |
| **Later start, asked the moment it answers** | | | |
| Reference | 205 / 211 / 211 | 113 / 113 / 113 | 6 / 6 / 6 |
| Wording search, KJV | 4988 / 5196 / 5196 | **407 / 489 / 489** | 107 / 125 / 125 |
| Wording search, another edition | 5217 / 5306 / 5306 | **510 / 584 / 584** | 134 / 264 / 264 |
| Named verse heard | 3411 / 4013 / 4013 | **123 / 178 / 178** | 25 / 39 / 39 |
| Quotation heard | 2899 / 3194 / 3194 | **501 / 585 / 585** | 90 / 92 / 92 |
| Next verse | 291 / 295 / 295 | 103 / 110 / 110 | 3 / 5 / 5 |
| Start to answering | 1209 / 1482 / 1574 | 1290 / 1495 / 1591 | 369 / 569 / 772 |
| **In use** | | | |
| Reference | 1.1 / 2.6 / 71 | 1.4 / 2.5 / 71 | 1.0 / 1.6 / 2.0 |
| Wording or event search | 11 / 105 / 298 | 9 / 186 / 302 | 3.5 / 23 / 39 |
| Edition change, every edition | 1.4 / 68 / 78 | 2.2 / 71 / 93 | 1.0 / 1.8 / 3.4 |
| Next / previous, a different edition each time | 74 / 92 / 106 | **1.3 / 2.5 / 73** | 1.0 / 1.1 / 1.3 |
| Live words | 9 / 83 / 88 | 5 / 96 / 108 | 3.2 / 7.6 / 20 |
| Push to screens | 1.8 / 73 / 78 | 1.9 / 62 / 68 | 1.3 / 3.3 / 4.5 |
| Memory | 186 MB | 135 MB | 156 MB |

At full speed every target is met. Held back, the very first wording search or quotation is **on or slightly over the 500 ms target**, and first references slightly over 100 ms. The indexes were ready 6.6 s after a first start and 1.6 s after a later one (2.1 s and 0.7 s at full speed); from then on the "in use" rows apply.

In the browser (`test/browser/live-intelligence.js`, both pages slowed 4×, 300 words a minute): a verse named mid-sentence was on the projection about 1.0 s after it was named, of which 0.6 s is the three words that must follow; the John 6 passage was ready about 4 s before its sentence ended; spoken commands took 0.5 s (p50), 1.0 s at most. Measured before this change to the indexes.

## Not proven here

- A real microphone, Chrome's own recognition, Groq and Whisper with a real key, vMix and a projector. Recognition was simulated word by word.
- The owner's database and editions, and the MacBook itself. The command above measures both, on a copy.
- Stories stay in the queue: showing one by itself has not been added.
