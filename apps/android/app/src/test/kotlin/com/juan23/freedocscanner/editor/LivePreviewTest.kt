package com.juan23.freedocscanner.editor

import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageBitmapConfig
import androidx.compose.ui.graphics.colorspace.ColorSpace
import androidx.compose.ui.graphics.colorspace.ColorSpaces
import androidx.compose.ui.unit.IntSize
import com.juan23.freedocscanner.FilterPreview
import com.juan23.freedocscanner.FilterPreviews
import com.juan23.freedocscanner.scan.Filter
import com.juan23.freedocscanner.scan.FilterKind
import java.io.File
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
@OptIn(ExperimentalCoroutinesApi::class)
class LivePreviewTest {
    private val scope = TestScope()
    private val worker = StandardTestDispatcher(scope.testScheduler)
    private val previews = FakePreviews()
    private val live = LivePreview(scope.backgroundScope, worker, previews)

    private val first = PreviewSubject(File("p1.jpg"), File("o1.jpg"), IntSize(100, 200))
    private val second = PreviewSubject(File("p2.jpg"), File("o2.jpg"), IntSize(100, 200))

    private fun shown() = live.picture.value?.let { "${it.page.name}: ${(it.image as FakePicture).name}" }

    @Test
    fun showsThePageWithTheFilter() {
        live.show(first, clean(1.5))
        scope.runCurrent()

        assertEquals("p1.jpg: o1.jpg clean 1.5", shown())
    }

    @Test
    fun opensAPageOnceForAllItsFilters() {
        live.show(first, clean(0.5))
        scope.runCurrent()
        live.show(first, clean(1.5))
        scope.runCurrent()

        assertEquals(listOf("open o1.jpg 100x200", "draw o1.jpg clean 0.5", "draw o1.jpg clean 1.5"), previews.steps)
    }

    @Test
    fun drawsOnlyTheNewestFilterThatWasAskedForWhileItDrew() {
        live.show(first, clean(0.1))
        previews.beforeDraw = {
            previews.beforeDraw = {}
            live.show(first, clean(0.2))
            live.show(first, clean(0.3))
        }
        scope.runCurrent()

        assertEquals(listOf("draw o1.jpg clean 0.1", "draw o1.jpg clean 0.3"), previews.steps.filter { it.startsWith("draw") })
        assertEquals("p1.jpg: o1.jpg clean 0.3", shown())
    }

    @Test
    fun closesThePageBeforeItOpensAnother() {
        live.show(first, clean(1.0))
        scope.runCurrent()
        live.show(second, clean(1.0))
        scope.runCurrent()

        assertEquals(listOf("o2.jpg"), previews.open)
        assertEquals("p2.jpg: o2.jpg clean 1.0", shown())
    }

    @Test
    fun neverShowsAPictureOfAnotherPage() {
        live.show(first, clean(1.0))
        scope.runCurrent()
        previews.beforeOpen = { assertNull(shown(), "page 1 stayed while page 2 opened") }
        live.show(second, clean(1.0))
        scope.runCurrent()

        live.show(first, clean(1.0))
        previews.beforeDraw = {
            previews.beforeDraw = {}
            live.show(second, clean(2.0))
        }
        scope.runCurrent()
        assertEquals("p2.jpg: o2.jpg clean 2.0", shown())
    }

    @Test
    fun aHiddenPreviewStaysHiddenWhenADrawingEndsLate() {
        live.show(first, clean(1.0))
        previews.beforeDraw = { live.hide() }
        scope.runCurrent()

        assertNull(shown())
        assertEquals(listOf("o1.jpg"), previews.open)
    }

    @Test
    fun keepsThePictureUntilTheChangedPageHasLoaded() {
        live.show(first, clean(1.0))
        scope.runCurrent()
        live.keepUntilLoaded(version = 3)

        live.pageLoaded(first.page, version = 3)
        assertEquals("p1.jpg: o1.jpg clean 1.0", shown(), "the old file loaded again")
        live.pageLoaded(second.page, version = 4)
        assertEquals("p1.jpg: o1.jpg clean 1.0", shown(), "another page loaded")
        live.pageLoaded(first.page, version = 4)
        assertNull(shown())
    }

    @Test
    fun aLoadedPageLeavesAPreviewThatIsNotWaitingForIt() {
        live.show(first, clean(1.0))
        scope.runCurrent()

        live.pageLoaded(first.page, version = 9)

        assertEquals("p1.jpg: o1.jpg clean 1.0", shown())
    }

    @Test
    fun closingFreesThePageAlsoWhileItDraws() {
        live.show(first, clean(1.0))
        previews.beforeDraw = { live.close() }
        scope.runCurrent()

        assertNull(shown())
        assertEquals(emptyList(), previews.open)
    }

    @Test
    fun aScreenThatClosesWhileThePageOpensFreesThePage() {
        val screen = CoroutineScope(StandardTestDispatcher(scope.testScheduler) + Job())
        val closing = LivePreview(screen, worker, previews)
        previews.beforeOpen = {
            screen.cancel()
            closing.close()
        }
        closing.show(first, clean(1.0))
        scope.runCurrent()

        assertEquals(listOf("open o1.jpg 100x200"), previews.steps)
        assertEquals(emptyList(), previews.open)
    }

    @Test
    fun aDamagedPageIsNotOpenedAgainForEachFilter() {
        previews.damaged += first.original
        live.show(first, clean(0.5))
        scope.runCurrent()
        live.show(first, clean(1.5))
        scope.runCurrent()

        assertNull(shown())
        assertEquals(listOf("open o1.jpg 100x200"), previews.steps)

        live.show(second, clean(1.0))
        scope.runCurrent()
        assertEquals("p2.jpg: o2.jpg clean 1.0", shown())
    }

    private fun clean(strength: Double) = Filter(FilterKind.CLEAN, strength)
}

internal class FakePreviews : FilterPreviews {
    val steps = mutableListOf<String>()
    val open = mutableListOf<String>()
    val damaged = mutableSetOf<File>()
    var beforeOpen: () -> Unit = {}
    var beforeDraw: () -> Unit = {}

    override fun open(original: File, shownSize: IntSize): FilterPreview {
        beforeOpen()
        steps += "open ${original.name} ${shownSize.width}x${shownSize.height}"
        if (original in damaged) throw IOException("Damaged ${original.name}")
        check(open.isEmpty()) { "${open.single()} is still open" }
        open += original.name
        return object : FilterPreview {
            override fun draw(filter: Filter): ImageBitmap {
                check(original.name in open) { "${original.name} is closed" }
                beforeDraw()
                val name = "${original.name} ${filter.kind.name.lowercase()} ${filter.strength}"
                steps += "draw $name"
                return FakePicture(name)
            }

            override fun close() {
                open -= original.name
            }
        }
    }
}

internal class FakePicture(val name: String) : ImageBitmap {
    override val width = 1
    override val height = 1
    override val colorSpace: ColorSpace = ColorSpaces.Srgb
    override val hasAlpha = false
    override val config = ImageBitmapConfig.Argb8888

    override fun readPixels(buffer: IntArray, startX: Int, startY: Int, width: Int, height: Int, bufferOffset: Int, stride: Int) = Unit

    override fun prepareToDraw() = Unit
}
