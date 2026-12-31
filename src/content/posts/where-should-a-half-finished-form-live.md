---
title: Where should a half-finished form live?
description: Four places to keep a form draft when Android kills your process, and three questions to choose between them.
date: 2026-12-30
cover: survival
---

Someone is halfway through a long form with three photos attached. They switch to another app to check a detail. Android needs memory and kills your process. When they come back, the form is empty.

Where should that draft have been? There are four reasonable answers. A small demo that keeps the same counter in four places shows where the first two break. Every counter starts at 5, on a Pixel 7a emulator running Android 17:

| Event | `remember` | `ViewModel` | `rememberSaveable` | `SavedStateHandle` |
| --- | --- | --- | --- | --- |
| Rotate | 0 | 5 | 5 | 5 |
| Process killed, reopened from Recents | 0 | 0 | 5 | 5 |
| Swiped away, reopened | 0 | 0 | 0 | 0 |

## Option 1: Keep it in a ViewModel

**Why it’s tempting:** it survives rotation and needs no serialization.

**What breaks it:** a `ViewModel` is an object in the app’s memory. A kill resets the counter to 0, and would empty the form.

**Verdict: rejected for the draft.** It still suits anything you can reload.

## Option 2: Put the whole form in saved state

**Why it’s tempting:** `rememberSaveable` and `SavedStateHandle` both survive the kill, with no database. Image bytes never belong here: saved state shares a [1 MB Binder buffer](https://developer.android.com/guide/components/activities/parcelables-and-bundles) with the process’s other transactions, and Android recommends under 50 KB in total.

**What breaks it:** a swipe from Recents clears it. Photo URIs can stop opening too: [photo picker access](https://developer.android.com/training/data-storage/shared/photo-picker) lasts by default until the app stops or the device restarts.

**Verdict: right for a short form, rejected for this one.**

## Option 3: Autosave to SharedPreferences or DataStore

**Why it’s tempting:** it’s on disk, so it survives both the kill and the swipe, with no schema. Prefer DataStore: pending `SharedPreferences.apply()` writes can [block the main thread](https://android-developers.googleblog.com/2020/09/prefer-storing-data-with-jetpack.html) when an Activity stops.

**What breaks it:** structure. Several drafts, or photos that each have an upload status, turn it into a hand-made database.

**Verdict: right for one simple draft.**

## Option 4: Room, plus the draft ID in saved state

**Why it’s tempting:** each draft and each photo gets its own row.

**What it costs:** a schema, migrations and a cleanup rule for abandoned drafts. Android gives no callback before a kill, so the form must autosave shortly after the user stops typing. A swipe clears the ID too, so a fresh start must look for open drafts.

**Verdict: chosen for this form.** A database isn’t always overkill. It depends on the state you need to keep, and this draft has to outlive a swipe and track three photos.

## Why does saved state survive the kill?

Option 4 relies on it. Who holds the ID?

- **The app’s own process?** No. `SavedStateRegistry` lives there and dies with it. What survives is the `Bundle` it produces, sent to `system_server` when the Activity stops.
- **`system_server`, under the process ID?** No. The new process has a new ID.
- **`system_server`, under the package name?** No. After a swipe the package is the same, but the counters are at 0.
- **`system_server`, with the Activity’s record in its task?** Yes. A kill leaves that `ActivityRecord` in place. A swipe removes the task and the `Bundle` with it.

```mermaid
%%{init: {"sequence": {"mirrorActors": false, "width": 130, "height": 45, "actorMargin": 20, "diagramMarginX": 8, "noteMargin": 6}}}%%
sequenceDiagram
    actor User
    participant SS as system_server
    participant App as App process
    User->>SS: Press Home
    App->>SS: Activity stops,<br/>Bundle sent<br/>over Binder
    Note over SS: Bundle kept in<br/>ActivityRecord
    Note over App: Process killed,<br/>memory lost
    User->>SS: Reopen from<br/>Recents
    SS->>App: New process,<br/>Bundle sent back
    Note over App: onCreate restores<br/>the saved values
```

## The decision

I’d ask three questions, in this order:

1. **Must it outlive the task?** If a swipe shouldn’t lose it, it goes on disk, however small it is.
2. **If not, is it small?** If the screen’s whole saved state stays under 50 KB, saved state is enough. If it may grow past that, save an ID and load the data through a repository.
3. **On disk, what shape is it?** DataStore for one simple draft, Room for several drafts or tracked photos. The repository hides which one, so it can change later.

For this form, that means Room, a draft ID in saved state, and photos copied into app storage. If space is tight, `takePersistableUriPermission()` keeps access without a copy.

## Test the kill, not just the rotation

Rotation keeps the process alive, so it can’t catch this bug.

1. Fill in part of the form and note the process ID with `adb shell pidof <package>`.
2. Press Home, then run `adb shell am kill <package>`.
3. Run `pidof` again. It should print nothing.
4. Reopen the app from Recents and check the form.
5. Swipe the app away, reopen it, and check that the draft is still offered.

Don’t skip step 3. `am kill` can leave the process running without an error. Avoid Force stop, which also discards the saved state.

The four-counter demo is [on GitHub](https://github.com/samnamdeo1306/AndroidFundamentals/blob/master/app/src/main/java/io/github/samnamdeo1306/androidfundamentals/ProcessDeathScreen.kt).
