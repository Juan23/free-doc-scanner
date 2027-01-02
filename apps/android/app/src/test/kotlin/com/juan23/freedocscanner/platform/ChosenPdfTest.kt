package com.juan23.freedocscanner.platform

import android.provider.DocumentsContract
import android.system.ErrnoException
import android.system.OsConstants
import com.juan23.freedocscanner.scan.OldPdfLost
import com.juan23.freedocscanner.scan.isStorageFull
import java.io.FileNotFoundException
import java.io.IOException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.junit.After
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
@Config(sdk = [36], shadows = [UnsyncedDisk::class, WatchedClient::class])
class ChosenPdfTest {
    @get:Rule val folder = TemporaryFolder()

    private val provider by lazy { Robolectric.setupContentProvider(DocumentProvider::class.java, AUTHORITY) }
    private val document by lazy { folder.newFile().apply { writeText("a longer old document") } }
    private val newPdf by lazy { folder.newFile().apply { writeText("new") } }
    private val workFolder by lazy { folder.newFolder() }
    private val pdf by lazy {
        ChosenPdf(
            RuntimeEnvironment.getApplication().contentResolver,
            DocumentsContract.buildDocumentUri(AUTHORITY, "1"),
            workFolder,
        )
    }

    @After fun forgetErrors() = UnsyncedDisk.reset()

    @Before
    fun setUp() {
        provider.document = document
    }

    @Test
    fun `replaces everything in the chosen file`() {
        pdf.replaceWith(newPdf)

        assertEquals("new", document.readText())
        assertEquals(emptyList(), workFolder.list().orEmpty().toList())
    }

    @Test
    fun `a write that fails brings the old document back`() {
        provider.failingWrites = 1

        assertFailsWith<IOException> { pdf.replaceWith(newPdf) }
        pdf.deleteIfEmpty()

        assertEquals("a longer old document", document.readText())
        assertEquals(emptyList(), workFolder.list().orEmpty().toList())
    }

    @Test
    fun `a full phone that reports it only at the end brings the old document back`() {
        UnsyncedDisk.errors += OsConstants.ENOSPC

        val error = assertFailsWith<ErrnoException> { pdf.replaceWith(newPdf) }

        assertTrue(error.isStorageFull)
        assertEquals("a longer old document", document.readText())
    }

    @Test
    fun `an old document that does not come back is reported as lost, and leaves no broken one`() {
        UnsyncedDisk.errors += listOf(OsConstants.ENOSPC, OsConstants.ENOSPC)

        assertTrue(assertFailsWith<OldPdfLost> { pdf.replaceWith(newPdf) }.isStorageFull)
        assertEquals("", document.readText())
    }

    @Test
    fun `a files app that has just stopped is asked again`() {
        provider.deadCalls = 1

        pdf.replaceWith(newPdf)

        assertEquals("new", document.readText())
    }

    @Test
    fun `the app that holds the document is kept until the file is complete`() {
        pdf.replaceWith(newPdf)

        val readOld = "release"
        assertEquals(listOf(readOld, "sync", "release"), UnsyncedDisk.steps)
    }

    @Test
    fun `a document that cannot be written is not reported as lost`() {
        provider.isWritable = false

        assertFailsWith<FileNotFoundException> { pdf.replaceWith(newPdf) }
        assertEquals("a longer old document", document.readText())
    }

    @Test
    fun `a cloud document that has no disk to wait for is saved`() {
        UnsyncedDisk.errors += OsConstants.EINVAL

        pdf.replaceWith(newPdf)

        assertEquals("new", document.readText())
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
