package com.juan23.freedocscanner

import android.app.Application
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.juan23.freedocscanner.scan.PdfTarget
import java.io.File
import java.io.OutputStream
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class SavedSoundTest {
    @get:Rule val folder = TemporaryFolder()

    private var played = 0
    private val model by lazy { AppModel(ApplicationProvider.getApplicationContext<Application>()) { played++ } }
    private val page by lazy { drawnPage(folder.newFile("p1.jpg")) }

    private fun save() {
        waitFor { !model.library.state.value.isBusy && !model.library.state.value.isLoading }
        model.library.dismissNotice()
        model.library.savePdf(listOf(page), object : PdfTarget {
            override fun open() = OutputStream.nullOutputStream()

            override fun delete() = Unit
        })
        waitFor { model.library.state.value.notice != null }
    }

    private fun waitFor(condition: () -> Boolean) {
        val end = System.currentTimeMillis() + 5_000
        while (!condition()) {
            check(System.currentTimeMillis() < end) { "Too slow: ${model.library.state.value}" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    fun `each save sounds after a capture with sound, until another scan opens`() {
        save()
        assertEquals(0, played)

        model.setSound(true)
        save()
        save()
        assertEquals(2, played)

        model.scanOpenedFromList()
        save()
        assertEquals(2, played)
    }
}
