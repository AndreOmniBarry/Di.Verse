# Di.Verse v1.12.1 — owner validation on Windows

This guide covers the actual church Windows PC that runs vMix and/or the Windows audio bridge. GitHub's Windows Server 2025 smoke test proves the packaged runtime and supervisor can start on a hosted Windows server; it does **not** replace testing on the church desktop, its audio devices, network and vMix installation.

Keep the existing working installation and data untouched until the candidate passes. Record OS/build, package version, device name, result and timings only. Do not record audio, sermon text, Bible text, API keys or session transcripts.

## 1. Identify the Windows PC and support state

Open PowerShell and run:

```powershell
Get-ComputerInfo | Select-Object WindowsProductName, WindowsVersion, OsBuildNumber, OsArchitecture
Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, BuildNumber, OSArchitecture
node --version
```

For the actual servicing state, open **Settings → Windows Update** and confirm there are no outstanding security updates. Record whether the PC is Windows 11 or Windows 10 and, if Windows 10, whether it is enrolled in the applicable Consumer or Commercial Extended Security Updates (ESU) programme.

**Production OS rule:** Windows 10's ordinary support ended on 14 October 2025. Without an applicable active ESU programme, it no longer receives regular security updates and should not be approved as a production church operator PC. ESU provides security updates only; it does not restore normal feature updates or general technical support. Prefer a currently serviced Windows 11 edition/build. See [Microsoft's Windows 10 lifecycle notice](https://learn.microsoft.com/en-us/lifecycle/announcements/windows-10-end-of-support) and [ESU guidance](https://support.microsoft.com/en-us/windows/deployment/updates-lifecycle/windows-10-support-has-ended-on-october-14-2025).

## 2. Install the candidate without disturbing the current setup

1. Download the Windows zip from the [validated candidate installer artifact](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48062902641/artifacts/16170455263).
2. Extract it to a new folder. Do not overwrite the existing Di.Verse install or its data folder.
3. Follow the included `READ ME FIRST.txt` and installer instructions.
4. Launch the candidate and confirm the Operator page opens and reports version 1.12.1.
5. Confirm that the production database, settings, keys and songs were not copied into or overwritten by the test installation unless you explicitly performed a safe approved migration.

## 3. Validate the real Focusrite / mixer audio bridge

Use the existing steps B1–B6 in [the voice and church hardware test plan](VOICE_AND_HARDWARE_TEST_PLAN_V1_12.md). Specifically verify:

- The Windows bridge starts and pairs with the live Di.Verse operator session.
- The selected Focusrite/mixer input is the intended pulpit/desk feed.
- The level meter responds to speech and the Operator reports the correct input name.
- Audio reaches the Mac operator once only; it does not get double-captured by the Mac microphone.
- Network loss/reconnect is recovered cleanly, and a restart uses a fresh pairing link.
- A real scripture reference is transcribed and queued with Groq available; no API key is printed or exposed in the report.

## 4. Validate vMix and physical output

Use the v1.12 church-room test, especially steps 14–19:

1. Open the candidate projection URL as the vMix browser input.
2. Verify the logo, verse text, translation badge and lower-third layouts.
3. Exercise full-screen, split-screen, squeeze and transparent livestream overlay.
4. Confirm the camera geometry and overlay positions at the actual production resolution.
5. Restart Di.Verse and confirm the vMix input reloads the current projection.
6. Leave the setup running through a rehearsal and confirm no blank page, stale projection or unexpected reload occurs.

The automated Chrome 86/CEF static guard checks the projection HTML, inline scripts, `backgrounds.js` and `scripture-text.js` for selected newer JavaScript/CSS features. It is a preventive regression check, not proof of physical rendering in the church's vMix CEF build.

## 5. Results to return

| Item | Record |
|---|---|
| Windows edition / version / build | |
| Servicing state (Windows Update current? Windows 10 ESU active?) | |
| Di.Verse version and commit | |
| Focusrite / mixer model and input | |
| Bridge pairing and reconnect | Pass / Fail / Degraded / Not tested |
| Live audio and scripture reference | Pass / Fail / Degraded / Not tested |
| vMix version and browser input | |
| Projector / broadcast output resolution | |
| Full-screen / split / squeeze / overlay | Pass / Fail / Degraded / Not tested |
| Rehearsal duration and stability | |
| Any latency or errors (no transcript text) | |

Do not send the Bible database, recordings, sermon transcripts, credentials or API keys.
