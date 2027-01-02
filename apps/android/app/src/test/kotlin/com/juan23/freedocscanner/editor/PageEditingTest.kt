package com.juan23.freedocscanner.editor

import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.ViewModelStore
import com.juan23.freedocscanner.scan.DefaultFilter
import com.juan23.freedocscanner.scan.DraftStore
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import com.juan23.freedocscanner.scan.Photo
import com.juan23.freedocscanner.scan.SavedScanStore
import com.juan23.freedocscanner.scan.Scan
import com.juan23.freedocscanner.scan.ScanEngine
import com.juan23.freedocscanner.scan.ScanLibrary
import java.io.File
import java.io.IOException
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.Rule
import org.junit.rules.TemporaryFolder

@OptIn(ExperimentalCoroutinesApi::class)
class PageEditingTest {
    @get:Rule val phone = TemporaryFolder()

    private val scope = TestScope()
    private val main = StandardTestDispatcher(scope.testScheduler)
    private val engine = TextEngine()
    private val previews = FakePreviews()
    private val library by lazy {
        ScanLibrary(
            scope.backgroundScope, main, engine, SavedScanStore(File(phone.root, "scans")), DraftStore(phone.root),
            DefaultFilter(phone.root), gallery = { _, _ -> }, exports = phone.root,
        )
    }
    private val editing by lazy { PageEditing(library, main, previews).apply { pageSpace = IntSize(300, 400) } }
    private val grey = Filter(FilterKind.GRAYSCALE)
    private val thumbnail = IntSize(72, 96)

    @BeforeTest fun start() = Dispatchers.setMain(main)

    @AfterTest fun end() = Dispatchers.resetMain()

    private fun openScan(): Scan {
        val folder = phone.newFolder("scans", "100")
        for (number in 1..2) {
            File(folder, "p$number.jpg").writeText("clean page $number")
            File(folder, "o$number.jpg").writeText("page $number")
            File(folder, "f$number.json").writeText("""{"kind":"clean","strength":1}""")
        }
        library.load()
        scope.runCurrent()
        val scan = library.state.value.scans.single()
        scope.backgroundScope.launch { editing.read(scan.pages) }
        scope.runCurrent()
        return scan
    }

    private fun shownPicture() = (editing.preview.value?.image as FakePicture?)?.name

    @Test
    fun `a chosen filter shows at once and stays until the saved page is on the screen`() {
        val scan = openScan()
        val page = scan.pages[0]
        editing.apply(scan, scan.pages, page, grey)
        assertEquals(grey, editing.stored.value[page]?.filter)
        scope.runCurrent()

        assertEquals("o1.jpg grayscale 1.0", shownPicture())
        assertEquals(listOf("grayscale page 1", "grayscale page 2"), scan.pages.map(File::readText))
        editing.pageLoaded(page, 1)
        assertNull(editing.preview.value)
    }

    @Test
    fun `a filter that fails takes its preview away and shows the old filter again`() {
        val scan = openScan()
        val page = scan.pages[0]
        engine.isBroken = true
        editing.apply(scan, listOf(page), page, grey)
        scope.runCurrent()

        assertNull(editing.preview.value)
        assertEquals(FilterKind.CLEAN, editing.stored.value[page]?.filter?.kind)
    }

    @Test
    fun `a turn draws the thumbnails again and opens the turned photo for the next preview`() {
        val scan = openScan()
        val page = scan.pages[0]
        editing.showThumbnails(page, thumbnail)
        scope.runCurrent()
        val before = assertNotNull(editing.thumbnails.value[page])
        editing.rotate(page, thumbnail)
        scope.runCurrent()

        val after = assertNotNull(editing.thumbnails.value[page])
        assertEquals(FilterKind.entries.toSet(), after.keys)
        assert(before !== after)
        previews.steps.clear()
        editing.preview(page, grey)
        scope.runCurrent()
        assertEquals(listOf("open o1.jpg 300x400", "draw o1.jpg grayscale 1.0"), previews.steps)
    }

    @Test
    fun `pages with different filters share none, so that each filter can be chosen for all`() {
        val scan = openScan()
        assertEquals(FilterKind.CLEAN, editing.stored.value.sharedFilter(scan.pages)?.kind)
        editing.apply(scan, scan.pages.take(1), scan.pages[0], grey)
        scope.runCurrent()
        assertNull(editing.stored.value.sharedFilter(scan.pages))
    }

    @Test
    fun `a closed screen leaves no photo open`() {
        val page = openScan().pages[0]
        val screen = ViewModelStore().apply { put("editing", editing) }
        editing.preview(page, grey)
        scope.runCurrent()
        assertEquals(listOf("o1.jpg"), previews.open)
        screen.clear()
        assertEquals(emptyList(), previews.open)
    }

    @Test
    fun `thumbnails of a page that was just seen are kept`() {
        val page = openScan().pages[0]
        repeat(2) {
            editing.showThumbnails(page, thumbnail)
            scope.runCurrent()
        }
        assertEquals(1, previews.steps.count { it.startsWith("open") })
    }
}

private class TextEngine : ScanEngine<Photo> {
    var isBroken = false

    override fun open(photo: File): Photo = error("The editor opens no camera photo")

    override fun clean(original: File, filter: Filter, destination: File) {
        if (isBroken) throw IOException("Broken")
        destination.writeText("${filter.kind.name.lowercase()} ${original.readText()}")
    }

    override fun turn(jpeg: ByteArray, clockwiseQuarterTurns: Int) = "turned ${jpeg.decodeToString()}".toByteArray()

    override fun shrink(jpeg: ByteArray, width: Int, height: Int): ByteArray = jpeg
}
