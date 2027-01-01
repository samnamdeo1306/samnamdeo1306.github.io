---
title: Why doesn’t an endless loop freeze your app?
description: The main thread loops forever and stays responsive, yet two seconds of work in a click handler freezes it. The difference is who can wake the thread.
date: 2027-01-01T12:01:00Z
---

A user taps a button, and its click handler takes two seconds. Scrolling stops, the screen stops updating, and more taps do nothing. We say the handler blocked the main thread.

But that thread was already in an infinite loop before the tap, and nobody noticed. Why does one kind of “never returns” run the app, while the other freezes it?

## The loop is the app

An app’s main thread enters [`Looper.loop()`](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/java/android/os/Looper.java) [at startup](/posts/from-launcher-tap-to-first-activity/) and stays there. Without the logging and tracing, it does this:

```kotlin
while (true) {
    val message = queue.next() ?: return // may wait here
    message.target.dispatchMessage(message)
}
```

It takes one message, runs it to the end, and takes the next. Lifecycle callbacks, clicks and frames all get their turn through this loop. So your code doesn’t compete with the loop. The loop is what calls it.

If the main loop ever ended, `ActivityThread` would throw “Main thread loop unexpectedly exited”, and the app would crash.

## Two ways to wait

When nothing is due, `queue.next()` puts the thread to sleep in a Linux call, [`epoll_wait`](https://android.googlesource.com/platform/system/core/+/refs/heads/main/libutils/Looper.cpp), and it uses almost no CPU. `Thread.sleep()` puts it to sleep too. What differs is who can wake it:

| | Waiting in `queue.next()` | Waiting in `Thread.sleep(2000)` |
| --- | --- | --- |
| A touch arrives | Wakes and handles it | Touch waits |
| A frame is due | Wakes and draws it | Frame is missed |
| Another thread posts a message | Wakes and runs it | Message waits |
| Nothing happens | Keeps sleeping | Wakes after 2 seconds |

Think of a chef working through order tickets. With no tickets, the chef rests beside the bell, and any new order gets an answer. A chef who walks out for two seconds is resting too, but can’t hear the bell.

Heavy work has the same effect as `Thread.sleep()`. The thread is busy instead of asleep, but it still isn’t back at the queue.

## When does the delayed task run?

This click handler makes the rule visible:

```kotlin
button.setOnClickListener {
    handler.postDelayed(task, 500)
    Thread.sleep(2000)
}
```

The first question to ask is which thread `handler` belongs to. A `Handler` isn’t a queue. It’s tied to one Looper, which owns the queue, and the task runs on that Looper’s thread.

| `handler` is tied to | `task` runs after about | Is the UI frozen? |
| --- | --- | --- |
| The main Looper | 2,000 ms | Yes, for 2 seconds |
| A background `HandlerThread` | 500 ms | Yes, for 2 seconds |

On the main Looper, the message joins the queue immediately, [stamped with the time it’s due](https://developer.android.com/reference/android/os/Handler). At 500 ms it’s ready, but the only thread that can run it is still inside the click handler.

```mermaid
%%{init: {"sequence": {"mirrorActors": false, "width": 130, "height": 45, "actorMargin": 40, "diagramMarginX": 8, "noteMargin": 6}}}%%
sequenceDiagram
    participant M as Main thread
    participant Q as MessageQueue
    M->>Q: 0 ms: add task,<br/>due at 500 ms
    Note over M: Thread.sleep(2000)
    Note over Q: 500 ms: task is due,<br/>nobody takes it
    M->>Q: 2,000 ms: handler<br/>returns, next()
    Q->>M: task
    Note over M: task runs
```

So `postDelayed` promises “not before”, never “exactly at”. The background handler is on time, but it doesn’t help the user, because the main thread is still asleep.

## What if it’s `delay()` instead?

Put the same test in a coroutine on the main thread, and swap one line:

```kotlin
scope.launch(Dispatchers.Main) {
    handler.postDelayed(task, 500)
    delay(2000)
}
```

It’s tempting to say the task still runs after 2 seconds. It runs at about 500 ms. `delay` [doesn’t block the thread](https://kotlinlang.org/api/kotlinx.coroutines/kotlinx-coroutines-core/kotlinx.coroutines/delay.html). On the main dispatcher, it [posts a delayed message](https://github.com/Kotlin/kotlinx.coroutines/blob/master/ui/kotlinx-coroutines-android/src/HandlerDispatcher.kt) to resume the coroutine later, and the thread goes back to the queue. The coroutine waits for 2 seconds, and the thread doesn’t.

In the kitchen, `delay` is setting a timer and taking the next ticket.

## How long is too long?

Android [names three stages](https://developer.android.com/topic/performance/vitals/render), and the user feels each one differently:

| Main thread is held for | Result |
| --- | --- |
| More than about 16 ms | A missed frame at 60 fps. At 120 fps, the limit is 8 ms |
| More than 700 ms | A frozen frame |
| 5 seconds, with a touch waiting | An [ANR](https://developer.android.com/topic/performance/vitals/anr), “Application Not Responding” |

It doesn’t have to be one slow message. Ten messages of 5 ms each can use up several frames if they’re ahead of the next one. Android’s guide warns about tasks that are [“either too numerous or too long”](https://developer.android.com/topic/performance/threads).

The thread doesn’t have to be busy either. Waiting for a lock, or for a slow Binder call to another process, holds the queue just as well.

## Why “Loading…” never appears

The same rule explains a common bug:

```kotlin
button.setOnClickListener {
    label.text = "Loading…"
    val result = loadForTwoSeconds()
    label.text = result
}
```

The user never sees “Loading…”. Setting the text only asks for a new frame, and that frame is work for the main thread too. It can’t be drawn until the handler returns. By then the label already holds the result.

The fix is to give the thread back between the two changes:

```kotlin
scope.launch(Dispatchers.Main) {
    label.text = "Loading…"
    val result = withContext(Dispatchers.Default) { loadForTwoSeconds() }
    label.text = result
}
```

Use `Dispatchers.IO` instead if the work is waiting on the disk or network.

## Fixes that don’t fix it

Three changes look like they move the work, but leave it on the main thread:

- **Wrapping it in `handler.post { }`.** With a main thread handler, the freeze only starts one message later.
- **Adding a delay.** `postDelayed` changes when the freeze happens, not how long it lasts.
- **Marking the function `suspend`.** That doesn’t change threads. Blocking code called from `Dispatchers.Main` still blocks it.

I’d choose by asking what the work needs:

1. **It doesn’t touch the UI.** Move it to a background dispatcher, and return only the result to the main thread.
2. **It must touch the UI.** Do less of it, or split it into small messages so that touches and frames can run in between.

## See it on your own device

Post the same task to both kinds of handler, then block the main thread:

```kotlin
val main = Handler(Looper.getMainLooper())
val worker = Handler(HandlerThread("worker").apply { start() }.looper)

button.setOnClickListener {
    val start = SystemClock.uptimeMillis()
    fun log(name: String) =
        Log.d("LoopDemo", "$name: ${SystemClock.uptimeMillis() - start} ms")

    main.postDelayed({ log("main") }, 500)
    worker.postDelayed({ log("worker") }, 500)
    Thread.sleep(2000)
}
```

Run `adb logcat -s LoopDemo Choreographer` and tap the button. I ran the same test from a Compose button, in a debug build on an Android 17 emulator. Over five taps:

| Handler | Due | Ran after (median) | Range |
| --- | --- | --- | --- |
| Background | 500 ms | 502 ms | 501–505 ms |
| Main | 500 ms | 2,026 ms | 2,006–2,035 ms |

The background task was never more than 5 ms late. The main task always waited for the full two-second sleep, and then a little longer.

On three of the five taps, `Choreographer` also logged 120 or 121 skipped frames, which is two seconds at 60 fps. Those were also the three slowest main results, because the late frame ran before the task. The likely reason is that the queue is ordered by due time, and that frame had been due since around the tap. Once the thread is free, an overdue task still has to wait its turn.

The loop was never the problem. The app stays responsive as long as every message gives the thread back quickly.
