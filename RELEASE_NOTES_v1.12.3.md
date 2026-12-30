# Di.Verse v1.12.3 (candidate)

A guided first launch, and one refined interface across Operator, Settings,
Bibles and Songs. Listening, detection, search and projection work as in
v1.12.2. Groq stays the primary provider and Whisper the backup.

## First launch
- Di.Verse checks the Bible library by itself, once, and shows each stage as it
  really happens: found, opened, translations counted, whole library checked
  for damage, search prepared.
- The count of translations is a real count. The full check has no percentage,
  because its end can't be known: it shows what it is doing and for how long.
- A long check holds nobody up. Operator can be opened while it carries on.
- Refreshing, opening more windows or pressing Check again never starts a
  second check. It runs in its own low-priority process and only reads, so
  verses, Next and Push are answered meanwhile.
- While that goes on, an Editor's Choice screen with a gold fern wreath shows
  what Di.Verse does and lets the operator choose a look. The progress stays in
  view, and Operator opens as soon as the library can be used. It states only
  what was found on this computer, and says that it is the team's own pick.
- A missing Groq key is mentioned, with what still works. Nothing is sent
  anywhere to find out.
- Later launches go straight to Operator. The welcome comes back only if the
  library needs attention, never after a restart in the middle of a service.

## If the library is damaged or missing
- The welcome says so before the service and offers what helps: check again,
  restore a backup, add Bibles, or go on.
- Restoring now also works when the current library is damaged. It failed
  before, because the safety copy could not be made. The damaged file is kept.

## Interface
- Six looks instead of navy alone: Studio (neutral graphite, the new start),
  Daylight, Fern, Walnut, Midnight (the earlier navy) and High contrast, or
  the computer's own light or dark setting. Choose under Settings, Appearance.
  The church's screens are not affected.
- A new operator sees the three steps for showing a verse, with one to try. It
  goes to the queue like any other; nothing is shown until they push it.
- One set of buttons, selectors, switches, type and spacing on every page the
  operator works in, in plain words.
- Layouts for narrower windows and for 200% zoom.
- Every control can be reached and named by keyboard and screen reader, with a
  clear focus ring. Text meets WCAG AA contrast. Reduced motion is respected.
- Space on a button reached with Tab now presses that button. It used to put
  the selected verse on screen. After a mouse click Space still pushes.
- Notes and problems look different from each other.

## Unchanged
Bible text, translations, imports, songs, keys, the projection and preacher
pages, and the About page. The only new file in the data folder is
`db/startup.json`, which remembers the last check and that the welcome was shown.
