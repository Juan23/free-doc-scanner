package com.juan23.freedocscanner

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlinx.coroutines.runBlocking
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class AppModelTest {
    @Test
    fun `the start deletes the private files that an old or stopped app left in the cache`() {
        val application = ApplicationProvider.getApplicationContext<Application>()
        val cache = application.cacheDir
        val left = listOf("DocumentScanner/Taxes.pdf", "Camera/shot.jpg", "photo123.jpg")
        for (path in left + "image_cache/page") File(cache, path).apply { parentFile?.mkdirs() }.writeText("private")

        val exports = File(application.noBackupFilesDir, "exports/pdf123.tmp").apply { parentFile?.mkdirs() }
        exports.writeText("private")
        val photo = application.newPhotoFile()

        AppModel(application)
        val end = System.currentTimeMillis() + 5_000
        while (cache.list().orEmpty().size + exports.length() + photos(application) > 1 && System.currentTimeMillis() < end) Thread.sleep(5)

        assertEquals(listOf("image_cache"), cache.list().orEmpty().toList())
        assertFalse(exports.exists())
        assertFalse(photo.exists())
    }

    @Test
    fun `opening the app again keeps the private files of a save that still runs`() {
        val application = ApplicationProvider.getApplicationContext<Application>()
        val first = AppModel(application)
        runBlocking(first.worker) {}
        val oldPdf = File(application.exportsFolder, "old123.tmp").apply { parentFile?.mkdirs() }
        oldPdf.writeText("the only copy")

        val second = AppModel(application)
        runBlocking(second.worker) {}

        assertEquals("the only copy", oldPdf.readText())
    }

    @Test
    fun `a new photo is not in the cache, which Android can empty on a full phone`() {
        val application = ApplicationProvider.getApplicationContext<Application>()

        assertFalse(application.newPhotoFile().startsWith(application.cacheDir))
    }

    private fun photos(application: Application) = application.photosFolder.list().orEmpty().size
}
