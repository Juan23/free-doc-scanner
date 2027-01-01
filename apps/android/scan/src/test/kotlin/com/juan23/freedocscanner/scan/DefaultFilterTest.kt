package com.juan23.freedocscanner.scan

import java.io.File
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DefaultFilterTest {
    @get:Rule val phone = TemporaryFolder()

    private val defaultFilter by lazy { DefaultFilter(phone.root) }

    @Test
    fun `new scans are clean until the user chooses, also when the choice is damaged`() {
        assertEquals(Filter(FilterKind.CLEAN, 1.0), defaultFilter.read())
        File(phone.root, "filter").writeText("""{"kind":"gray","str""")
        assertEquals(Filter(FilterKind.CLEAN, 1.0), defaultFilter.read())
    }

    @Test
    fun `clean-up that was off in an old version stays off until the user chooses a filter`() {
        File(phone.root, "clean-up-off").createNewFile()
        assertEquals(FilterKind.ORIGINAL, defaultFilter.read().kind)
        defaultFilter.save(Filter(FilterKind.GRAYSCALE))
        assertEquals(FilterKind.GRAYSCALE, defaultFilter.read().kind)
    }

    @Test
    fun `the record has the strength, because older versions refuse one without it`() {
        defaultFilter.save(Filter(FilterKind.ORIGINAL))
        assertEquals("""{"kind":"original","strength":1.0}""", File(phone.root, "filter").readText())
    }
}
