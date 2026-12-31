---
title: What happens between a launcher tap and your first Activity?
description: A cold start passes through four processes before your code runs. Knowing the order shows which part of a slow launch is yours to fix.
date: 2027-01-01
---

Someone taps your app’s icon and waits. The app has no process yet, so this is a cold start, the slowest kind. By the time `Activity.onCreate` runs, the launch has passed through four processes, and your app was the last of them to exist.

The order matters when a launch is slow, because it separates the work Android does from the work you added.

| Step | Process | What crosses a process boundary |
| --- | --- | --- |
| 1. The launcher calls `startActivity` | Launcher | Binder call to `system_server` |
| 2. `system_server` finds no process for the app | `system_server` | Unix socket request to Zygote |
| 3. Zygote forks | Zygote | Nothing, the child starts running as your app |
| 4. The main thread prepares its Looper | Your app | Binder call to tell `system_server` it’s ready |
| 5. `Application.onCreate` runs | Your app | `system_server` sends the instruction over Binder |
| 6. `Activity.onCreate` runs | Your app | `system_server` sends the instruction over Binder |

```mermaid
%%{init: {"sequence": {"mirrorActors": false, "width": 90, "height": 45, "actorMargin": 10, "diagramMarginX": 4, "noteMargin": 6}}}%%
sequenceDiagram
    participant L as Launcher
    participant SS as system_server
    participant Z as Zygote
    L->>SS: startActivity<br/>(Binder)
    Note over SS: No process<br/>for this app
    SS->>Z: Start one<br/>(Unix socket)
    create participant App as Your app
    Z->>App: fork
    Note over App: Main Looper<br/>prepared
    App->>SS: Ready (Binder)
    SS->>App: Create Application (Binder)
    Note over App: Application<br/>.onCreate
    SS->>App: Launch Activity (Binder)
    Note over App: Activity<br/>.onCreate
```

The launcher has no special role here. It’s an app with its own process, asking `system_server` to start an Activity as any other app would.

## Why fork instead of starting fresh?

[Zygote](https://source.android.com/docs/core/runtime/zygote) starts at boot, with the Android Runtime running and the common framework classes already loaded. A forked app inherits all of that, so it skips the work.

It also saves memory, through **copy-on-write**. A fork doesn’t duplicate Zygote’s memory. Parent and child [point to the same pages](https://developer.android.com/topic/performance/memory-overview), and [Linux copies a page](https://man7.org/linux/man-pages/man2/fork.2.html) only when one of them writes to it. The writer gets a private copy, and the other still sees the original.

Think of a class sharing one printed handbook. A student who wants to write on a page photocopies that page, and everyone else keeps reading the original. Dozens of apps can share one copy of the framework this way, as long as they mostly read it. An app that writes to many shared pages loses the saving, one private page at a time.

That’s also why Zygote loads framework code and not yours. Your classes would slow down boot and end up in every other app’s process.

## Why does Zygote use a socket instead of Binder?

Every message in the table travels over Binder except the request to Zygote. The reason is what Zygote does next: it forks, and forking is only safe when no other thread is busy.

A process that receives Binder calls normally has a pool of threads to answer them. But `fork()` gives the child all of the parent’s memory but [only one of its threads](https://man7.org/linux/man-pages/man2/fork.2.html), the one that called it. Suppose Zygote did use Binder:

1. Thread A is answering a Binder call and holds a lock.
2. Thread B calls `fork()` to create your app.
3. Your app’s copy of memory says the lock is taken, but thread A doesn’t exist there to release it.
4. The first time your app needs that lock, it waits forever.

It’s like photocopying an office while a colleague is inside a locked room. The copy has the locked door, but nobody inside to open it.

With a socket, Zygote needs no thread pool. One thread reads a request, forks, and goes back for the next.

## Why does the Looper come first?

It’s easy to assume that `Application.onCreate` is where the app begins. Android’s own [startup guide](https://developer.android.com/topic/performance/issues/launch-time) lists “Create the app object” before “Launch the main thread”.

That’s a simplified view. The process enters at `ActivityThread.main()`, which [does three things in order](https://dev.to/pyricau/android-vitals-diving-into-cold-start-waters-5hi6): it prepares the main Looper, attaches to `system_server`, and starts looping. The instruction to create your `Application` then arrives as [a message on that queue](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/java/android/app/ActivityThread.java). Without a Looper, nothing could run it.

This has a practical consequence. `Application.onCreate` and `Activity.onCreate` run on the same thread, one after the other. Every millisecond spent in the first delays the second.

## Which part is yours?

Steps 1 to 4 belong to Android. Your code starts to count at step 5, so that’s where I’d look first:

1. **Libraries that start themselves.** Many use a `ContentProvider`, and providers are created before `Application.onCreate`. They cost time even if your `Application` class is empty. [App Startup](https://developer.android.com/topic/libraries/app-startup) lets them share one provider.
2. **`Application.onCreate`.** For each line, ask whether the first screen needs it. If not, create it on first use.
3. **`Activity.onCreate` and the first frame.** The user is still waiting after `onCreate` returns. [Time to initial display](https://developer.android.com/google/play/vitals/launch-time) ends at the first frame, and Android vitals counts a cold start of 5 seconds or more as excessive.

If the process is already alive, steps 2 to 5 don’t happen. So a slow `Application.onCreate` can hide when you test by pressing Back and reopening the app.

## See it on your own device

Android logs the main steps. Stop the app first, so that the next launch is cold:

```sh
adb shell am force-stop <package>
adb logcat -b events -T 1 -s am_proc_start am_proc_bound wm_on_create_called
```

Then tap the icon. `am_proc_start` is `system_server` starting the process, `am_proc_bound` is the app reporting back, and `wm_on_create_called` is logged once your Activity’s `onCreate` has run.

I launched my [demo app](https://github.com/samnamdeo1306/AndroidFundamentals) cold five times, as a debug build on an emulator running Android 17:

| Part of the launch | Median | Range |
| --- | --- | --- |
| First gap: start to bound | 103 ms | 99–352 ms |
| Second gap: bound to created | 1,170 ms | 1,157–1,366 ms |
| Creating the Activity, within that gap | 57 ms | 32–74 ms |
| Both gaps | 1,321 ms | 1,259–1,683 ms |

Android had the process running in about a tenth of a second. Most of the wait came after that, yet creating the Activity took only 57 ms of it, and this app has no `Application` class of its own. The other second or so went on what sits between them: loading the app’s code, starting any library providers and preparing the Activity.

So a long second gap doesn’t prove that your `onCreate` is slow. It tells you to record a trace of that gap before you change any code. Read the numbers as the shape of a launch, not as a benchmark. Android advises against measuring on [debug builds](https://developer.android.com/topic/performance/measuring-performance) or [emulators](https://developer.android.com/codelabs/android-macrobenchmark-inspect), because both distort timings.
