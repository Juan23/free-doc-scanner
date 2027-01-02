package com.juan23.freedocscanner.scan

import java.io.IOException
import kotlin.test.assertTrue
import org.junit.Test

class StorageFullTest {
    @Test
    fun `the phone is also full when the database of the shared folders says so`() {
        val error = IOException(IllegalStateException("database or disk is full (code 13 SQLITE_FULL)"))

        assertTrue(error.isStorageFull)
    }
}
