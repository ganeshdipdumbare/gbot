package dev.gbot.app

import android.content.Context
import android.content.ContextWrapper
import android.widget.FrameLayout
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.gbot.app.local.Browsers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Each bot browses in its own window on the phone; bots never share one. */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [35])
class BrowsersTest {
    private val ctx get() = ApplicationProvider.getApplicationContext<Context>()

    @Test fun eachBotHasItsOwnWindow() {
        val b = Browsers(ctx)
        val a = b.of("bot-a")
        assertSame(a, b.of("bot-a"))
        assertNotSame(a, b.of("bot-b"))
        assertNotSame(a.view(), b.of("bot-b").view())
    }

    @Test fun oneBotBrowsingDoesNotBlockAnother() {
        val b = Browsers(ctx)
        assertTrue(b.lock("bot-a").tryLock())
        assertTrue(b.lock("bot-b").tryLock())
        // The same bot's second run waits for its first.
        assertFalse(b.lock("bot-a").tryLock())
    }

    @Test fun closingABotGivesItAFreshWindowAndKeepsItsLock() {
        val b = Browsers(ctx)
        val first = b.of("bot-a")
        val lock = b.lock("bot-a")
        b.close("bot-a")
        // Closed at once, from any thread; the view goes on the main thread.
        shadowOf(android.os.Looper.getMainLooper()).idle()
        assertNotSame(first, b.of("bot-a"))
        assertSame(lock, b.lock("bot-a"))
        // A run still holding the old window can't bring it back to life.
        val steps = kotlinx.coroutines.runBlocking {
            listOf(
                runCatching { first.open("example.com") },
                runCatching { first.click(1) },
                runCatching { first.fill(1, "hi") },
                runCatching { first.pressEnter(1) },
            )
        }
        steps.forEach { assertTrue(it.exceptionOrNull()?.message.orEmpty().contains("closed")) }
    }

    @Test fun offscreenViewHasNonZeroSizeAndReattachesCleanly() {
        val b = Browsers(ctx)
        val ctrl = b.of("bot-a")
        val initial = ctrl.view()
        assertTrue(initial.measuredWidth > 0)
        assertTrue(initial.measuredHeight > 0)

        val host1 = FrameLayout(ctx)
        val ctx1 = ContextWrapper(ctx)
        val (w1, t1) = ctrl.attach(ctx1)
        assertSame(initial, w1)
        host1.addView(w1)
        assertSame(host1, w1.parent)
        assertSame(ctx1, (w1.context as ContextWrapper).baseContext)

        // Re-attaching while the old host is still alive moves the WebView cleanly.
        val host2 = FrameLayout(ctx)
        val ctx2 = ContextWrapper(ctx)
        val (w2, t2) = ctrl.attach(ctx2)
        assertSame(initial, w2)
        assertEquals(0, host1.childCount)
        host2.addView(w2)
        assertSame(host2, w2.parent)
        assertSame(ctx2, (w2.context as ContextWrapper).baseContext)

        // A late detach from the first screen's exit transition must not detach the second.
        ctrl.detach(w1, t1)
        assertSame(host2, w2.parent)
        assertSame(ctx2, (w2.context as ContextWrapper).baseContext)

        // Detaching the active screen removes the view and drops the host context.
        ctrl.detach(w2, t2)
        assertNull(w2.parent)
        assertSame(ctx.applicationContext, (w2.context as ContextWrapper).baseContext)
    }
}
