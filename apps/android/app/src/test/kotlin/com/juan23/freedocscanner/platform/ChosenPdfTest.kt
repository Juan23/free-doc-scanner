package com.juan23.freedocscanner.platform

import android.provider.DocumentsContract
import java.io.File
import kotlin.test.assertEquals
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

    private lateinit var document: File
    private val pdf = ChosenPdf(
        RuntimeEnvironment.getApplication().contentResolver,
        DocumentsContract.buildDocumentUri(AUTHORITY, "1"),
    )

    @Before
    fun setUp() {
        document = folder.newFile().apply { writeText("a longer old document") }
        Robolectric.setupContentProvider(DocumentProvider::class.java, AUTHORITY).document = document
    }

    @Test
    fun `replaces everything in the chosen file`() {
        pdf.open().use { it.write("new".toByteArray()) }

        assertEquals("new", document.readText())
    }

    @Test
    fun `deletes the chosen file`() {
        pdf.delete()

        assertFalse(document.exists())
    }

    private companion object {
        const val AUTHORITY = "files"
    }
}
