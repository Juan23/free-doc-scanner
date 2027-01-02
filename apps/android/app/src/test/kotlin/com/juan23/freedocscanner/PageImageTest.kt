package com.juan23.freedocscanner

import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class PageImageTest {
    @get:Rule val rule = createComposeRule()

    @get:Rule val folder = TemporaryFolder()

    @Test
    fun reportsTheVersionOnceItsPictureIsShown() {
        val page = drawnPage(folder.newFile("p1.jpg"))
        val loaded = mutableListOf<Int>()
        rule.setContent { PageImage(page, version = 3, contentDescription = null, Modifier.size(100.dp), onLoaded = { loaded += it }) }

        rule.waitUntil(5_000) { loaded.isNotEmpty() }

        assertEquals(3, loaded.first())
    }

    @Test
    fun hasNoPictureWhenTheFileGoesAwayWhileItLoads() {
        val page = object : File(drawnPage(folder.newFile("p1.jpg")).path) {
            // EXIF is read after the picture's size, and asks for this path.
            override fun getAbsolutePath(): String = super.getAbsolutePath().also { delete() }
        }

        assertNull(PagePictures.load(page, version = 0, IntSize(100, 100)))
        assertFalse(page.exists())
    }

    @Test
    fun aLongPageIsNeverTooLargeToDraw() {
        assertEquals(2, sampleSize(IntSize(4000, 6900), shown = IntSize(2100, 2100)))
        assertEquals(1, sampleSize(IntSize(3000, 4000), shown = IntSize(2100, 2100)))
    }

    @Test
    fun showsTheChangedFileAfterTheAppStartsAgain() {
        val page = drawnPage(folder.newFile("p1.jpg"), paper = 0xFFFFFFFF.toInt())
        var start by mutableStateOf(1)
        rule.setContent { key(start) { PageImage(page, version = 0, contentDescription = "page", Modifier.size(100.dp)) } }
        rule.waitUntil(5_000) { rule.onAllNodesWithContentDescription("page").fetchSemanticsNodes().isNotEmpty() }

        drawnPage(page, paper = 0xFF000000.toInt())
        PagePictures.forget()
        start = 2

        rule.waitUntil(5_000) {
            rule.onAllNodesWithContentDescription("page").fetchSemanticsNodes().isNotEmpty() &&
                rule.onNodeWithContentDescription("page").captureToImage().toPixelMap()[50, 2].red < 0.2f
        }
    }
}
