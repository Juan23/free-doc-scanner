package com.juan23.freedocscanner.library

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.juan23.freedocscanner.scan.Scan
import java.time.Instant
import java.util.TimeZone
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "en-rUS")
class ScanTitleTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val zone = TimeZone.getDefault()

    private val id = Instant.parse("2020-11-03T19:42:00Z").toEpochMilli().toString()

    @BeforeTest fun useUtc() = TimeZone.setDefault(TimeZone.getTimeZone("UTC"))

    @AfterTest fun restoreZone() = TimeZone.setDefault(zone)

    @Test fun `a scan without its own name shows a short date`() {
        val title = scanTitle(context, Scan(id, Scan.defaultName(id), emptyList()))

        assertEquals("Nov 3, 2020, 7:42 PM", title.replace(Regex("\\s"), " ").replace('\u202F', ' '))
    }

    @Test fun `a named scan shows its name`() {
        assertEquals("Tax 2020", scanTitle(context, Scan(id, "Tax 2020", emptyList())))
    }
}
