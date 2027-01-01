package com.juan23.freedocscanner.storage

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File
import java.io.IOException

class FiltersTest : StorageTest() {
    private val clean = Filter(FilterKind.CLEAN, 1.0)
    private val gray = Filter(FilterKind.GRAY, 2.0)
    private val original = Filter(FilterKind.ORIGINAL, 1.0)
    private val page get() = file("scans/1/p1.jpg")
    private val record get() = file("scans/1/f1.json")
    private val drawn = mutableListOf<File>()

    private val draw: DrawFilter = { photo, filter ->
        drawn += photo
        val text = photo.readText()
        if (text == "broken") throw IOException("unreadable page")
        "${filter.kind.stored}-${filter.strength}-$text".toByteArray()
    }

    private fun filter(filter: Filter, vararg pages: File = arrayOf(page)) = cleanPages(pages.toList(), filter, draw)

    @Test fun `writes the filter in place and keeps the untouched photo`() {
        put("scans/1/p1.jpg", "photo")
        assertEquals(0, filter(clean))
        assertEquals("clean-1.0-photo", page.readText())
        assertEquals("photo", file("scans/1/o1.jpg").readText())
        assertEquals(listOf("f1.json", "o1.jpg", "p1.jpg"), names("scans/1"))
    }

    @Test fun `defaults to Clean Normal and keeps a chosen filter in the JSON that the Expo app reads`() {
        assertEquals(clean, defaultFilter(documents))
        setDefaultFilter(documents, Filter(FilterKind.GRAY, 1.5))
        assertEquals(Filter(FilterKind.GRAY, 1.5), defaultFilter(documents))
        val stored = JSONObject(file("filter").readText())
        assertEquals("gray", stored.get("kind"))
        assertEquals(1.5, (stored.get("strength") as Number).toDouble(), 0.0)
    }

    @Test fun `turns an old clean-up-off file into Original once, then deletes it`() {
        put("clean-up-off", "")
        assertEquals(original, defaultFilter(documents))
        assertFalse(file("clean-up-off").exists())
        assertEquals(original, defaultFilter(documents))
    }

    @Test fun `ignores an unreadable filter file`() {
        for (text in listOf("""{"kind":"sepia","strength":1}""", """{"kind":"gray","str""", "")) {
            put("filter", text)
            assertEquals(text, clean, defaultFilter(documents))
        }
    }

    @Test fun `reads stored filters with any strength from 0 to 2, and nothing else`() {
        put("filter", """{"kind":"gray","strength":1}""")
        assertEquals(Filter(FilterKind.GRAY, 1.0), defaultFilter(documents))

        fun read(text: String): Filter? {
            put("scans/1/f1.json", text)
            return pageFilter(page)
        }
        assertEquals(Filter(FilterKind.CLEAN, 0.0), read("""{"kind":"clean","strength":0}"""))
        assertEquals(Filter(FilterKind.CLEAN, 0.5), read("""{"kind":"clean","strength":0.5}"""))
        assertEquals(Filter(FilterKind.ORIGINAL, 2.0), read("""{"kind":"original","strength":2}"""))
        assertNull(read("""{"kind":"clean","strength":2.5}"""))
        assertNull(read("""{"kind":"clean","strength":-0.5}"""))
        assertNull(read("""{"kind":"clean","strength":"1"}"""))
        assertNull(read("garbage"))
    }

    @Test fun `filters again from the untouched photo and puts it back for Original`() {
        put("scans/1/p1.jpg", "photo")
        for ((filter, expected) in listOf(clean to "clean-1.0-photo", gray to "gray-2.0-photo", original to "photo")) {
            assertEquals(0, filter(filter))
            assertEquals(expected, page.readText())
            assertEquals(filter, pageFilter(page))
        }
    }

    @Test fun `Original on a new page keeps the original and reports no page write`() {
        put("scans/1/p1.jpg", "photo")
        val results = mutableListOf<FilterPageResult>()
        assertEquals(0, cleanPages(listOf(page), original, draw, onResult = results::add))
        assertEquals(listOf(FilterPageResult(page, FilterStatus.CHANGED, written = false)), results)
        assertEquals("photo", file("scans/1/o1.jpg").readText())
        assertEquals("photo", page.readText())
        assertEquals(original, pageFilter(page))
    }

    @Test fun `skips a page already at the chosen filter unless its untouched original is gone`() {
        put("scans/1/p1.jpg", "filtered")
        put("scans/1/o1.jpg", "photo")
        put("scans/1/f1.json", """{"kind":"clean","strength":1}""")
        assertEquals(0, filter(clean))
        assertEquals("filtered", page.readText())
        assertEquals(emptyList<File>(), drawn)

        file("scans/1/o1.jpg").delete()
        assertEquals(0, filter(clean))
        assertEquals("filtered", file("scans/1/o1.jpg").readText())
        assertEquals(1, drawn.size)
    }

    @Test fun `reports each page in order, filters the rest when one fails and counts the failure`() {
        val pages = listOf("photo", "broken", "filtered", "last").mapIndexed { i, text -> put("scans/1/p${i + 1}.jpg", text) }
        put("scans/1/o3.jpg", "photo")
        put("scans/1/f3.json", """{"kind":"gray","strength":2}""")
        val progress = mutableListOf<Triple<Int, Int, Filter?>>()
        val results = mutableListOf<FilterPageResult>()
        assertEquals(1, cleanPages(pages, gray, draw, { n, total -> progress += Triple(n, total, pageFilter(pages[n - 1])) }, results::add))
        assertEquals(listOf(Triple(1, 4, null), Triple(2, 4, null), Triple(3, 4, gray), Triple(4, 4, null)), progress)
        assertEquals(
            listOf(
                FilterPageResult(pages[0], FilterStatus.CHANGED, true),
                FilterPageResult(pages[1], FilterStatus.FAILED, false),
                FilterPageResult(pages[2], FilterStatus.UNCHANGED, false),
                FilterPageResult(pages[3], FilterStatus.CHANGED, true),
            ),
            results,
        )
        assertEquals("broken", pages[1].readText())
        assertEquals(listOf(gray, null, gray, gray), pages.map(::pageFilter))
    }

    @Test fun `reads the filter every page shares, and null when they differ or one has none`() {
        val pages = (1..3).map { file("scans/1/p$it.jpg") }
        put("scans/1/f1.json", """{"kind":"gray","strength":2}""")
        put("scans/1/f2.json", """{"kind":"gray","strength":2}""")
        assertEquals(gray, sharedFilter(pages.take(2)))
        assertNull(sharedFilter(pages))
        put("scans/1/f2.json", """{"kind":"gray","strength":1}""")
        assertNull(sharedFilter(pages.take(2)))
        assertNull(sharedFilter(emptyList()))
    }

    @Test fun `keeps the earlier record and page when the filter or the staging write fails`() {
        put("scans/1/p1.jpg", "filtered")
        put("scans/1/f1.json", """{"kind":"gray","strength":2}""")
        put("scans/1/o1.jpg", "broken")
        assertEquals(1, filter(clean))
        assertEquals(gray, pageFilter(page))
        assertEquals("filtered", page.readText())

        put("scans/1/o1.jpg", "photo")
        // A folder in place of the staged file makes each write to it fail.
        put("scans/1/p1.jpg.tmp/blocker")
        assertEquals(1, filter(clean))
        assertEquals(1, filter(original))
        assertEquals(gray, pageFilter(page))
        assertEquals("filtered", page.readText())
    }

    @Test fun `drops the old record once publication starts and filters again on retry`() {
        put("scans/1/p1.jpg", "filtered")
        put("scans/1/o1.jpg", "photo")
        put("scans/1/f1.json", """{"kind":"gray","strength":2}""")
        val undeletable = object : File(page.path) {
            override fun delete() = false
        }
        assertEquals(1, filter(clean, undeletable))
        assertNull(pageFilter(page))
        assertEquals(0, filter(gray))
        assertEquals("gray-2.0-photo", page.readText())
    }

    @Test fun `retries from the untouched original when recording the filter fails after the page changed`() {
        put("scans/1/p1.jpg", "photo")
        val blocker = block("scans/1/f1.json")
        val results = mutableListOf<FilterPageResult>()
        assertEquals(1, cleanPages(listOf(page), clean, draw, onResult = results::add))
        assertEquals(listOf(FilterPageResult(page, FilterStatus.FAILED, written = true)), results)
        blocker.delete()
        assertEquals(0, filter(clean))
        assertEquals("clean-1.0-photo", page.readText())
        assertEquals("photo", file("scans/1/o1.jpg").readText())
        assertEquals(clean, pageFilter(page))
    }

    @Test fun `never overwrites a page whose name is not p-N with its filter record`() {
        val odd = put("scans/1/page.jpg", "photo")
        assertEquals(1, filter(clean, odd))
        assertEquals("photo", odd.readText())
        assertNull(pageFilter(odd))
    }

    @Test fun `finishes a pending turn before it filters`() {
        put("scans/1/p1.jpg", "page")
        put("scans/1/p1.jpg.tmp", "turned page")
        put("scans/1/p1.jpg.rotate", "")
        put("scans/1/o1.jpg.tmp", "turned photo")
        assertEquals(0, filter(clean))
        assertEquals("clean-1.0-turned photo", page.readText())
        assertEquals("turned photo", file("scans/1/o1.jpg").readText())
        assertEquals(listOf("f1.json", "o1.jpg", "p1.jpg"), names("scans/1"))
    }
}
