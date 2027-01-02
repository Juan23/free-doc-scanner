package com.juan23.freedocscanner.platform

import android.provider.DocumentsContract
import java.io.IOException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ChosenPdfTest {
    @get:Rule val folder = TemporaryFolder()

    private val provider by lazy { Robolectric.setupContentProvider(DocumentProvider::class.java, AUTHORITY) }
    private val document by lazy { folder.newFile().apply { writeText("a longer old document") } }
    private val newPdf by lazy { folder.newFile().apply { writeText("new") } }
    private val cache by lazy { folder.newFolder() }
    private val pdf by lazy {
        ChosenPdf(
            RuntimeEnvironment.getApplication().contentResolver,
            DocumentsContract.buildDocumentUri(AUTHORITY, "1"),
            cache,
        )
    }

    @Before
    fun setUp() {
        provider.document = document
    }

    @Test
    fun `replaces everything in the chosen file`() {
        pdf.replaceWith(newPdf)

        assertEquals("new", document.readText())
        assertEquals(emptyList(), cache.list().orEmpty().toList())
    }

    @Test
    fun `a write that fails brings the old document back`() {
        provider.failingWrites = 1

        assertFailsWith<IOException> { pdf.replaceWith(newPdf) }
        pdf.deleteIfEmpty()

        assertEquals("a longer old document", document.readText())
        assertEquals(emptyList(), cache.list().orEmpty().toList())
    }

    @Test
    fun `a write that fails leaves no new document`() {
        document.writeText("")
        provider.failingWrites = 1

        assertFailsWith<IOException> { pdf.replaceWith(newPdf) }
        pdf.deleteIfEmpty()

        assertFalse(document.exists())
    }

    @Test
    fun `a document that cannot be read can still be replaced`() {
        provider.isReadable = false

        pdf.replaceWith(newPdf)

        assertEquals("new", document.readText())
    }

    private companion object {
        const val AUTHORITY = "files"
    }
}
