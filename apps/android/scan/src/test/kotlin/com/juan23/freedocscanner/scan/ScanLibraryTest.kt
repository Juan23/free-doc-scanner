package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.apache.pdfbox.Loader
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ScanLibraryTest {
    @get:Rule val phone = TemporaryFolder()

    private val engine = FakeEngine()
    private val scans by lazy { SavedScanStore(File(phone.root, "scans")) { 1 } }
    private val drafts by lazy { DraftStore(phone.root) }
    private val defaultFilter by lazy { DefaultFilter(phone.root) }
    private val gallery = FakeGallery()
    private val exports by lazy { File(phone.root, "exports") }
    private val light = Filter(FilterKind.CLEAN, 0.0)

    private class FakeGallery : Gallery {
        val names = mutableListOf<String>()
        var capacity = Int.MAX_VALUE

        override fun add(jpeg: File, fileName: String) {
            if (names.size == capacity) throw IOException("Full")
            names += fileName
        }
    }

    private fun TestScope.library() =
        newLibrary(scans).also {
            it.load()
            advanceUntilIdle()
        }

    private fun TestScope.newLibrary(scans: ScanStore) =
        ScanLibrary(this, StandardTestDispatcher(testScheduler), engine, scans, drafts, defaultFilter, gallery, exports)

    private val ScanLibrary.only get() = state.value.scans.single()

    private fun saveScan(id: String, vararg pages: String): File = scans.folder(id).apply {
        mkdirs()
        pages.forEachIndexed { index, content -> resolve("p${index + 1}.jpg").writeText(content) }
    }

    private fun saveDraft(draft: Draft): Draft =
        drafts.accept(draft, File(phone.root, "shot.jpg").apply { writeText("shot") }, PAGE)

    private fun draftAddingTo(id: String) =
        saveDraft(Draft.addingTo(Scan(id, "", emptyList()), nextPageNumber = 9, light))

    @Test
    fun `lists saved scans, newest first, without empty ones`() = runTest {
        saveScan("100", "old")
        saveScan("200")
        saveScan("300", "new")
        val state = library().state.value

        assertEquals(listOf("300", "100"), state.scans.map(Scan::id))
        assertFalse(state.isLoading)
        assertNull(state.unfinished)
    }

    @Test
    fun `a new capture uses the filter for new scans`() = runTest {
        val library = library()
        library.useForNewScans(light)
        advanceUntilIdle()
        library.startCapture()
        advanceUntilIdle()

        val capture = assertNotNull(library.state.value.capture)
        assertEquals(light, capture.filter)
        assertFalse(capture.addsToScan)
    }

    @Test
    fun `added pages start after the last page`() = runTest {
        saveScan("100", "a", "b")
        val library = library()
        library.startCapture(addingTo = library.only)
        advanceUntilIdle()

        val capture = assertNotNull(library.state.value.capture)
        assertEquals("100", capture.scanId)
        assertEquals(3, capture.firstFileNumber)
        assertEquals(3, capture.positionOf(0))
    }

    @Test
    fun `a new capture never replaces the unfinished scan`() = runTest {
        val draft = saveDraft(Draft.forNewScan("500", light))
        val library = library()
        assertEquals(UnfinishedScan.Ready(draft), library.state.value.unfinished)
        library.startCapture()
        advanceUntilIdle()
        assertEquals(LibraryProblem.UnfinishedScanFirst, library.state.value.problem)
        assertNull(library.state.value.capture)

        library.resume()
        advanceUntilIdle()
        assertEquals(draft, library.state.value.capture)
    }

    @Test
    fun `adding pages to the scan of the unfinished capture resumes it`() = runTest {
        saveScan("100", "a")
        val draft = draftAddingTo("100")
        val library = library()
        library.startCapture(addingTo = library.only)
        advanceUntilIdle()

        assertEquals(draft, library.state.value.capture)
    }

    @Test
    fun `discarding shows the pages that a stopped save already added`() = runTest {
        saveScan("100", "a")
        draftAddingTo("100")
        val library = library()
        File(scans.folder("100"), "p9.jpg").writeText("added")
        library.discardUnfinished()
        advanceUntilIdle()

        assertEquals(2, library.only.pages.size)
        assertNull(library.state.value.unfinished)
        assertNull(drafts.read())
    }

    @Test
    fun `leaving the camera shows the pages that a failed save already added`() = runTest {
        saveScan("100", "a")
        draftAddingTo("100")
        val library = library()
        library.resume()
        advanceUntilIdle()
        File(scans.folder("100"), "p9.jpg").writeText("added")
        library.captureEnded(CaptureEnd.Left)
        advanceUntilIdle()

        assertEquals(listOf("a", "added"), library.only.pages.map(File::readText))
    }

    @Test
    fun `an unreadable or orphaned unfinished scan can only be discarded`() = runTest {
        draftAddingTo("100")
        val library = library()
        assertEquals(UnfinishedScan.TargetDeleted, library.state.value.unfinished)

        File(phone.root, "capture-draft/1.json").writeText("{")
        library.startCapture()
        advanceUntilIdle()
        assertEquals(UnfinishedScan.Unreadable, library.state.value.unfinished)
        assertEquals(LibraryProblem.UnfinishedScanFirst, library.state.value.problem)
    }

    @Test
    fun `a finished capture joins the list and a left one becomes the unfinished scan`() = runTest {
        val library = library()
        library.startCapture()
        advanceUntilIdle()
        saveScan("400", "page")
        library.captureEnded(CaptureEnd.Saved(assertNotNull(scans.read("400")).scan, addedToScan = false))
        advanceUntilIdle()
        assertEquals("400", library.only.id)
        assertNull(library.state.value.capture)

        library.startCapture()
        advanceUntilIdle()
        val draft = saveDraft(assertNotNull(library.state.value.capture))
        library.captureEnded(CaptureEnd.Left)
        advanceUntilIdle()
        assertEquals(UnfinishedScan.Ready(draft), library.state.value.unfinished)
    }

    @Test
    fun `a moved page takes its new place`() = runTest {
        saveScan("100", "a", "b", "c")
        val library = library()
        library.movePage(library.only, library.only.pages[2], to = 0)
        advanceUntilIdle()

        assertEquals(listOf("c", "a", "b"), library.only.pages.map(File::readText))
    }

    @Test
    fun `a moved page shows its new place at once and goes back when the move is refused`() = runTest {
        saveScan("100", "a", "b")
        draftAddingTo("100")
        val library = library()
        library.movePage(library.only, library.only.pages[1], to = 0)
        assertEquals(listOf("b", "a"), library.only.pages.map(File::readText))
        advanceUntilIdle()

        assertEquals(LibraryProblem.UnfinishedScanFirst, library.state.value.problem)
        assertEquals(listOf("a", "b"), library.only.pages.map(File::readText))
    }

    @Test
    fun `pages keep their numbers while a capture still adds to the scan`() = runTest {
        saveScan("100", "a", "b")
        draftAddingTo("100")
        val library = library()
        library.deletePage(library.only, library.only.pages[1])
        advanceUntilIdle()

        assertEquals(LibraryProblem.UnfinishedScanFirst, library.state.value.problem)
        assertEquals(2, library.only.pages.size)
    }

    @Test
    fun `the last page takes its scan with it`() = runTest {
        saveScan("100", "a", "b")
        val library = library()
        library.deletePage(library.only, library.only.pages[0])
        advanceUntilIdle()
        assertEquals(listOf("b"), library.only.pages.map(File::readText))

        library.deletePage(library.only, library.only.pages[0])
        advanceUntilIdle()
        assertEquals(emptyList(), library.state.value.scans)
        assertFalse(scans.folder("100").exists())
    }

    @Test
    fun `deleting the only page in view keeps a page that an unfinished rotation hides`() = runTest {
        val folder = saveScan("100", "a", "b")
        File(folder, "p2.jpg.rotate").createNewFile()
        val library = library()
        library.deletePage(library.only, library.only.pages.single())
        advanceUntilIdle()

        assertEquals(LibraryProblem.PageNotDeleted, library.state.value.problem)
        assertEquals("b", File(folder, "p2.jpg").readText())
    }

    @Test
    fun `a filter that fails on one page changes the others and names the page`() = runTest {
        saveScan("100", "a", "broken", "c")
        engine.broken += "broken"
        val library = library()
        val pages = library.only.pages
        library.applyFilter(library.only, pages, light)
        advanceUntilIdle()

        assertEquals(LibraryProblem.PagesNotFiltered(listOf(2)), library.state.value.problem)
        assertEquals(Notice.PagesChanged(2), library.state.value.notice)
        assertEquals(listOf("clean@0.0 a", "broken", "clean@0.0 c"), pages.map(File::readText))
        assertEquals(setOf(pages[0], pages[2]), library.state.value.pageVersions.keys)
    }

    @Test
    fun `a filter on one page needs no notice, because the page shows it`() = runTest {
        saveScan("100", "a")
        val library = library()
        library.applyFilter(library.only, library.only.pages, light)
        advanceUntilIdle()

        assertEquals("clean@0.0 a", library.only.pages.single().readText())
        assertNull(library.state.value.notice)
    }

    @Test
    fun `each turn loads the picture again`() = runTest {
        saveScan("100", "a")
        val library = library()
        val page = library.only.pages.single()
        val turns = Turns()
        repeat(2) {
            library.rotate(page, turns)
            advanceUntilIdle()
        }

        assertEquals("turn2 a", page.readText())
        assertEquals(2, library.state.value.pageVersions[page])
    }

    @Test
    fun `JPEGs are named by their place in the scan`() = runTest {
        saveScan("100", "a", "b", "c")
        val library = library()
        library.rename(library.only, "Tax 1/2")
        advanceUntilIdle()
        library.saveJpegs(library.only, library.only.pages.drop(1))
        advanceUntilIdle()

        assertEquals(listOf("Tax 1-2 p2.jpg", "Tax 1-2 p3.jpg"), gallery.names)
        assertEquals(Notice.JpegsSaved(2), library.state.value.notice)
    }

    @Test
    fun `a full gallery leaves the other pages for a retry`() = runTest {
        saveScan("100", "a", "b", "c")
        gallery.capacity = 1
        val library = library()
        val pages = library.only.pages
        library.saveJpegs(library.only, pages)
        advanceUntilIdle()

        assertEquals(LibraryProblem.JpegsNotSaved(saved = 1, remaining = pages.drop(1)), library.state.value.problem)
        assertNull(library.state.value.notice)
    }

    @Test
    fun `a full phone is the cause of a failed filter and a failed rotation, and another fault is not`() = runTest {
        saveScan("100", "a", "b")
        val library = library()
        val isFullAfter = { action: () -> Unit ->
            action()
            advanceUntilIdle()
            assertNotNull(library.state.value.problem)
            library.state.value.isStorageFull
        }
        val page = library.only.pages.first()
        engine.beforeStep = { throw IOException("Could not write", IOException("write failed: ENOSPC (No space left on device)")) }

        assertTrue(isFullAfter { library.applyFilter(library.only, library.only.pages, light) })
        assertTrue(isFullAfter { library.rotate(page, Turns()) })
        engine.beforeStep = { throw IOException("Broken") }
        assertFalse(isFullAfter { library.rotate(page, Turns()) })
    }

    @Test
    fun `a scan that is deleted while older ones load is gone at once`() = runTest {
        listOf("100", "200", "300").forEach { saveScan(it, "a") }
        lateinit var library: ScanLibrary
        val seen = mutableListOf<String>()
        library = newLibrary(object : ScanStore by scans {
            override fun read(id: String): StoredScan? {
                when (id) {
                    "200" -> library.delete(assertNotNull(library.state.value.scan("300")))
                    "100" -> seen += listOf("300", "100").filter(library.state.value::isGone)
                }
                return scans.read(id)
            }
        })
        library.load()
        advanceUntilIdle()

        assertEquals(listOf("300"), seen)
        assertEquals(listOf("200", "100"), library.state.value.scans.map(Scan::id))
    }

    private class FakePdfTarget : PdfTarget {
        var content: ByteArray? = null
        var isDeletedIfEmpty = false
        var error: IOException? = null

        override fun replaceWith(pdf: File) {
            error?.let { throw it }
            content = pdf.readBytes()
        }

        override fun deleteIfEmpty() {
            isDeletedIfEmpty = true
        }
    }

    @Test
    fun `a PDF goes to the chosen file`() = runTest {
        saveScan("100", "a")
        val library = library()
        library.only.pages.single().writeBytes(jpegOf(20, 30))
        val target = FakePdfTarget()
        library.savePdf(library.only.pages, target)
        advanceUntilIdle()

        assertEquals(Notice.PdfSaved, library.state.value.notice)
        assertEquals(1, Loader.loadPDF(assertNotNull(target.content)).use { it.numberOfPages })
        assertFalse(target.isDeletedIfEmpty)
        assertEquals(emptyList(), exports.list().orEmpty().toList())
    }

    @Test
    fun `a PDF that fails does not touch the content of the chosen file`() = runTest {
        saveScan("100", "a", "not a JPEG")
        val library = library()
        library.only.pages.first().writeBytes(jpegOf(20, 30))
        val target = FakePdfTarget()
        library.savePdf(library.only.pages, target)
        advanceUntilIdle()

        assertEquals(LibraryProblem.PdfNotSaved(), library.state.value.problem)
        assertNull(target.content)
        assertTrue(target.isDeletedIfEmpty)
        assertEquals(emptyList(), exports.list().orEmpty().toList())
    }

    @Test
    fun `a PDF that cannot start removes the new empty file`() = runTest {
        saveScan("100", "a")
        val library = library()
        exports.writeText("a file in the place of the folder")
        val target = FakePdfTarget()
        library.savePdf(library.only.pages, target)
        advanceUntilIdle()

        assertTrue(target.isDeletedIfEmpty)
    }

    @Test
    fun `a PDF that takes the old one with it is reported`() = runTest {
        saveScan("100", "a")
        val library = library()
        library.only.pages.single().writeBytes(jpegOf(20, 30))
        val target = FakePdfTarget().apply { error = OldPdfNotKept(OldPdf.LOST, IOException("No space left on device")) }
        library.savePdf(library.only.pages, target)
        advanceUntilIdle()

        assertEquals(LibraryProblem.PdfNotSaved(OldPdf.LOST), library.state.value.problem)
        assertTrue(library.state.value.isStorageFull)
    }

    @Test
    fun `a scan that cannot be read does not hide the others`() = runTest {
        saveScan("300", "a")
        saveScan("200", "b").resolve("pages-1.json").mkdir()
        saveScan("100", "c")
        val library = library()
        assertEquals(listOf("300", "100"), library.state.value.scans.map(Scan::id))
        assertEquals(LibraryProblem.ScansNotLoaded, library.state.value.problem)
    }

    @Test
    fun `a scan whose only page is hidden is reported, and loading again brings it back`() = runTest {
        val folder = saveScan("100", "a")
        File(folder, "p1.jpg.rotate").createNewFile()
        val library = library()
        assertEquals(emptyList(), library.state.value.scans)
        assertTrue(library.state.value.hasHiddenPages)

        File(folder, "o1.jpg").writeText("original")
        library.load()
        advanceUntilIdle()
        assertEquals("a", library.only.pages.single().readText())
        assertFalse(library.state.value.hasHiddenPages)
    }

    @Test
    fun `a second action does nothing while one runs`() = runTest {
        saveScan("100", "a")
        val library = library()
        val page = library.only.pages.single()
        library.rotate(page, Turns())
        library.delete(library.only)
        assertIs<LibraryActivity.Working>(library.state.value.activity)
        advanceUntilIdle()

        assertEquals("turn1 a", page.readText())
        assertEquals(1, library.state.value.scans.size)
    }
}
