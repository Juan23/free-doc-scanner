package com.juan23.freedocscanner

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import java.io.File
import kotlin.test.assertEquals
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
        val left = listOf("DocumentScanner/Taxes.pdf", "Camera/shot.jpg", "photo123.jpg", "pdf123.tmp")
        for (path in left + "image_cache/page") File(cache, path).apply { parentFile?.mkdirs() }.writeText("private")

        AppModel(application)
        val end = System.currentTimeMillis() + 5_000
        while (cache.list().orEmpty().size > 1 && System.currentTimeMillis() < end) Thread.sleep(5)

        assertEquals(listOf("image_cache"), cache.list().orEmpty().toList())
    }
}
