package com.juan23.freedocscanner.engine

import kotlin.test.assertEquals
import org.junit.Test

class NativeHandleTest {
    private val freed = mutableListOf<Long>()
    private val handle = NativeHandle(address = 7) { freed += it }

    @Test
    fun `a close during a call frees the object once, after the call`() {
        handle.use {
            handle.close()
            handle.close()
            assertEquals(emptyList(), freed)
        }

        assertEquals(listOf(7L), freed)
    }
}
