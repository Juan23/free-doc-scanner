package com.juan23.freedocscanner

import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.dp
import kotlin.test.assertEquals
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
    fun reportsEachVersionOnceItsPictureIsShown() {
        val page = drawnPage(folder.newFile("p1.jpg"))
        val loaded = mutableListOf<Int>()
        var version by mutableIntStateOf(0)
        rule.setContent { PageImage(page, version, contentDescription = null, Modifier.size(100.dp), onLoaded = { loaded += it }) }
        rule.waitUntil { loaded.isNotEmpty() }

        version = 1
        rule.waitUntil { loaded.size > 1 }

        assertEquals(listOf(0, 1), loaded)
    }
}
