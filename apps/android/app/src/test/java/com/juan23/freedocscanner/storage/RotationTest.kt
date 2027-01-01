package com.juan23.freedocscanner.storage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException

class RotationTest : StorageTest() {
    private val page get() = file("scans/1/p1.jpg")
    private val original get() = file("scans/1/o1.jpg")
    private var encodes = 0

    private val turn: TurnJpeg = { jpeg, turns ->
        encodes++
        val text = String(jpeg)
        if (text == "broken") throw IOException("unreadable page")
        "$text>$turns".toByteArray()
    }

    private fun rotate(turns: Int, target: File = page) = RotationSession().rotatePage(target, turns, turn)

    private fun putPair() {
        put("scans/1/p1.jpg", "page")
        put("scans/1/o1.jpg", "photo")
    }

    private fun contents() = listOf(page.readText(), original.readText())

    @Test fun `turns a page without an original in place`() {
        for ((turns, expected) in listOf(1 to "page>1", 2 to "page>2", 3 to "page>3", -1 to "page>3", 5 to "page>1", 0 to "page", 4 to "page")) {
            put("scans/1/p1.jpg", "page")
            rotate(turns)
            assertEquals(expected, page.readText())
            assertEquals(listOf("p1.jpg"), names("scans/1"))
        }
    }

    @Test fun `uses the starting JPEGs for every turn and restores their bytes`() {
        putPair()
        val session = RotationSession()
        for (expected in listOf(listOf("page>1", "photo>1"), listOf("page>2", "photo>2"), listOf("page>3", "photo>3"), listOf("page", "photo"))) {
            session.rotatePage(page, 1, turn)
            assertEquals(expected, contents())
            assertEquals(listOf("o1.jpg", "p1.jpg"), names("scans/1"))
        }
    }

    @Test fun `turns the newly filtered JPEG on the next tap`() {
        putPair()
        val session = RotationSession()
        session.rotatePage(page, 1, turn)
        assertEquals(0, cleanPages(listOf(page), Filter(FilterKind.GRAY, 1.0), { photo, _ -> "gray ${photo.readText()}".toByteArray() }))
        session.rotatePage(page, 1, turn)
        assertEquals(listOf("gray photo>1>1", "photo>1>1"), contents())
    }

    @Test fun `encodes identical files only once`() {
        put("scans/1/p1.jpg", "photo")
        put("scans/1/o1.jpg", "photo")
        rotate(1)
        assertEquals(listOf("photo>1", "photo>1"), contents())
        assertEquals(1, encodes)
    }

    @Test fun `rejects a page or original it cannot read, leaving the pair as it was`() {
        for (pair in listOf(listOf("broken", "photo"), listOf("page", "broken"))) {
            put("scans/1/p1.jpg", pair[0])
            put("scans/1/o1.jpg", pair[1])
            assertThrows(IOException::class.java) { rotate(1) }
            assertEquals(pair, contents())
            assertEquals(listOf("o1.jpg", "p1.jpg"), names("scans/1"))
        }
    }

    private fun pageFailingDelete(times: Int) = object : File(page.path) {
        var left = times
        override fun delete() = if (left-- > 0) false else super.delete()
    }

    @Test fun `finishes the turn on both files when deleting the page fails once`() {
        putPair()
        rotate(1, pageFailingDelete(times = 1))
        assertEquals(listOf("page>1", "photo>1"), contents())
        assertEquals(listOf("o1.jpg", "p1.jpg"), names("scans/1"))
    }

    @Test fun `rejects a persistent publication error, and the next tap only finishes that turn`() {
        putPair()
        val session = RotationSession()
        assertThrows(IOException::class.java) { session.rotatePage(pageFailingDelete(times = 9), 1, turn) }
        assertEquals(listOf("o1.jpg", "p1.jpg", "p1.jpg.rotate", "p1.jpg.tmp"), names("scans/1"))
        session.rotatePage(page, 1, turn)
        assertEquals(listOf("page>1", "photo>1"), contents())
        assertEquals(listOf("o1.jpg", "p1.jpg"), names("scans/1"))
        session.rotatePage(page, 1, turn)
        assertEquals(listOf("page>1>1", "photo>1>1"), contents())
    }

    @Test fun `keeps the complete turned page when its rename fails after the old page is deleted`() {
        put("scans/1/p1.jpg", "page")
        val dir = file("scans/1")
        val lockedAfterDelete = object : File(page.path) {
            override fun delete() = super.delete().also { lock(dir) }
        }
        assertThrows(IOException::class.java) { rotate(1, lockedAfterDelete) }
        unlock(dir)
        assertTrue(file("scans/1/p1.jpg.tmp").isFile)
        assertEquals(listOf(page), listScans(documents).single().pages)
        assertEquals("page>1", page.readText())
    }
}
