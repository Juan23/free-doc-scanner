package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PageEditorTest {
    @get:Rule val folder = TemporaryFolder()

    private val engine = FakeEngine()
    private val editor = PageEditor(engine)
    private val page by lazy { File(folder.root, "p1.jpg") }
    private val original by lazy { File(folder.root, "o1.jpg") }
    private val light = Filter(FilterKind.CLEAN, 0.0)
    private val grayscale = Filter(FilterKind.GRAYSCALE)

    @Before fun savePage() = page.writeText("photo")

    @Test
    fun `a second filter starts from the untouched photo`() {
        assertTrue(editor.applyFilter(page, light))
        assertTrue(editor.applyFilter(page, grayscale))

        assertEquals("grayscale@1.0 photo", page.readText())
        assertEquals("photo", original.readText())
        assertEquals(grayscale, PageFiles.filterOf(page))
    }

    @Test
    fun `Original brings the untouched photo back`() {
        editor.applyFilter(page, light)
        editor.applyFilter(page, Filter(FilterKind.ORIGINAL))

        assertEquals("photo", page.readText())
        assertEquals(FilterKind.ORIGINAL, PageFiles.filterOf(page)?.kind)
    }

    @Test
    fun `the filter that a page already has does no work`() {
        editor.applyFilter(page, light)
        engine.steps.clear()

        assertFalse(editor.applyFilter(page, light))
        assertEquals(emptyList(), engine.steps)
    }

    @Test
    fun `a failed filter keeps the page and its record`() {
        editor.applyFilter(page, light)
        engine.broken += "photo"
        assertFailsWith<IOException> { editor.applyFilter(page, grayscale) }

        assertEquals("clean@0.0 photo", page.readText())
        assertEquals(light, PageFiles.filterOf(page))
    }

    @Test
    fun `a filter whose record cannot be written leaves the page as it was`() {
        for (name in listOf("f1.json", "f1.json.part")) {
            val blocked = File(folder.root, name).block()
            assertFailsWith<IOException> { editor.applyFilter(page, grayscale) }
            assertEquals("photo", page.readText(), name)
            blocked.deleteRecursively()
        }
        editor.applyFilter(page, grayscale)
        assertEquals("grayscale@1.0 photo", page.readText())
        assertEquals(grayscale, PageFiles.filterOf(page))
    }

    @Test
    fun `the old record goes before the new page comes, so that a stop between them never leaves a wrong one`() {
        editor.applyFilter(page, light)
        engine.beforeStep = { page.apply { delete() }.block() }
        assertFailsWith<IOException> { editor.applyFilter(page, grayscale) }

        assertNull(PageFiles.filterOf(page))
    }

    @Test
    fun `a damaged or impossible record counts as no record`() {
        for (text in listOf("", "garbage", """{"kind":"gray","str""", """{"kind":"sepia","strength":1}""", """{"kind":"clean","strength":2.5}""")) {
            File(folder.root, "f1.json").writeText(text)
            assertNull(PageFiles.filterOf(page), text)
        }
    }

    @Test
    fun `a page whose original is lost gets one again, although its record is there`() {
        editor.applyFilter(page, light)
        original.delete()

        assertTrue(editor.applyFilter(page, light))
        assertEquals("clean@0.0 photo", original.readText())
    }

    @Test
    fun `a filter finishes a rotation that stopped halfway`() {
        // The old app deleted the original before it published the turned one.
        File(folder.root, "o1.jpg.tmp").writeText("turned photo")
        File(folder.root, "p1.jpg.tmp").writeText("turned page")
        File(folder.root, "p1.jpg.rotate").createNewFile()
        editor.applyFilter(page, light)

        assertEquals("clean@0.0 turned photo", page.readText())
        assertEquals("turned photo", original.readText())
        assertEquals(setOf("p1.jpg", "o1.jpg", "f1.json"), folder.root.list()?.toSet())
    }

    @Test
    fun `turns add up from the first JPEG and four of them restore it`() {
        editor.applyFilter(page, light)
        val turns = Turns()
        editor.rotate(page, turns)
        editor.rotate(page, turns)
        assertEquals("turn2 clean@0.0 photo", page.readText())
        assertEquals("turn2 photo", original.readText())

        repeat(2) { editor.rotate(page, turns) }
        assertEquals("clean@0.0 photo", page.readText())
        assertEquals("photo", original.readText())
    }

    @Test
    fun `a turn after a filter turns the filtered page`() {
        editor.applyFilter(page, light)
        val turns = Turns()
        editor.rotate(page, turns)
        editor.applyFilter(page, grayscale)
        editor.rotate(page, turns)

        assertEquals("turn1 grayscale@1.0 turn1 photo", page.readText())
        assertEquals("turn1 turn1 photo", original.readText())
    }

    @Test
    fun `a turn also turns an original that was kept after the turn before`() {
        val turns = Turns()
        editor.rotate(page, turns)
        editor.applyFilter(page, Filter(FilterKind.ORIGINAL))
        editor.rotate(page, turns)

        assertEquals("turn1 turn1 photo", page.readText())
        assertEquals("turn1 turn1 photo", original.readText())
    }

    @Test
    fun `a page without an original turns alone`() {
        editor.rotate(page, Turns())

        assertEquals("turn1 photo", page.readText())
        assertNull(PageFiles.originalOf(page))
    }

    @Test
    fun `a rotation that stopped halfway is finished before the next change`() {
        editor.applyFilter(page, light)
        // The original is published, and the page still waits.
        original.writeText("turned photo")
        File(folder.root, "p1.jpg.tmp").writeText("turned page")
        File(folder.root, "p1.jpg.rotate").createNewFile()

        editor.rotate(page, Turns())
        assertEquals("turned page", page.readText())
        assertEquals("turned photo", original.readText())
        assertEquals(setOf("p1.jpg", "o1.jpg", "f1.json"), folder.root.list()?.toSet())
    }

    @Test
    fun `a turn that could not be published is finished by the next tap and continued by the one after`() {
        editor.applyFilter(page, light)
        val turns = Turns()
        editor.rotate(page, turns)
        engine.beforeStep = { step -> if (step == "turn clean@0.0 photo") page.apply { delete() }.block() }
        assertFailsWith<IOException> { editor.rotate(page, turns) }

        engine.beforeStep = {}
        page.deleteRecursively()
        editor.rotate(page, turns)
        assertEquals(listOf("turn2 clean@0.0 photo", "turn2 photo"), listOf(page, original).map(File::readText))
        editor.rotate(page, turns)
        assertEquals(
            listOf("turn1 turn2 clean@0.0 photo", "turn1 turn2 photo"),
            listOf(page, original).map(File::readText),
        )
    }

    @Test
    fun `a page that equals its original is encoded once`() {
        editor.applyFilter(page, Filter(FilterKind.ORIGINAL))
        editor.rotate(page, Turns())

        assertEquals(listOf("turn photo"), engine.steps)
        assertEquals("turn1 photo", original.readText())
    }

    @Test
    fun `a failed turn leaves the page and its original as they were`() {
        editor.applyFilter(page, light)
        for (unreadable in listOf("clean@0.0 photo", "photo")) {
            engine.broken.apply { clear() } += unreadable
            assertFailsWith<IOException> { editor.rotate(page, Turns()) }

            assertEquals("clean@0.0 photo", page.readText())
            assertEquals("photo", original.readText())
            assertEquals(setOf("p1.jpg", "o1.jpg", "f1.json"), folder.root.list()?.toSet())
        }
    }
}
