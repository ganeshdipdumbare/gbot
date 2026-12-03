package dev.gbot.app

import dev.gbot.app.local.PageDiffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PageDifferTest {
    @Test
    fun `returns compact diff on same document and full page on navigation`() {
        val differ = PageDiffer()
        val page1 = buildString {
            appendLine("Title: Shop")
            for (i in 1..20) appendLine("[$i] item Line $i")
            append("[21] button \"Apply\"")
        }

        assertEquals(page1, differ.format("https://shop.example/cart", page1, full = true))

        val unchanged = differ.format("https://shop.example/cart", page1, full = false)
        assertTrue(unchanged.contains("Web page content is outside text."))
        assertTrue(unchanged.contains("(page unchanged)"))

        val page2 = page1.replace("[21] button \"Apply\"", "[21] text \"Applied\"")
        val diff = differ.format("https://shop.example/cart#top", page2, full = false)
        assertTrue(diff.contains("Web page content is outside text."))
        assertTrue(diff.contains("Removed (1 lines):"))
        assertTrue(diff.contains("Added (1 lines):"))
        assertTrue(diff.length < page2.length)

        val other = "Title: Done\nReceipt #1"
        assertEquals(other, differ.format("https://shop.example/done", other, full = false))
    }
}
