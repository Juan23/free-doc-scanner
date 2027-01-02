package com.juan23.freedocscanner.platform

import android.provider.DocumentsContract
import android.system.ErrnoException
import android.system.OsConstants
import com.juan23.freedocscanner.scan.OldPdf
import com.juan23.freedocscanner.scan.OldPdfNotKept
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
@Config(sdk = [36], shadows = [UnsyncedDisk::class, WatchedClient::class, BrokenDownload::class])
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

    @After
    fun forgetErrors() {
        UnsyncedDisk.reset()
        BrokenDownload.isBroken = false
    }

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
        assertEquals(emptyList(), UnsyncedDisk.cuts)
        assertEquals("a longer old document", document.readText())
    }

    @Test
    fun `an old document gets more tries while the phone makes room`() {
        UnsyncedDisk.errors += List(3) { OsConstants.ENOSPC }

        assertFailsWith<ErrnoException> { pdf.replaceWith(newPdf) }

        assertEquals("a longer old document", document.readText())
    }

    @Test
    fun `an old document that is there but perhaps not on the disk is not reported as lost`() {
        UnsyncedDisk.errors += List(4) { OsConstants.ENOSPC }

        val error = assertFailsWith<OldPdfNotKept> { pdf.replaceWith(newPdf) }

        assertEquals(OldPdf.UNCERTAIN, error.oldPdf)
        assertTrue(error.isStorageFull)
        assertEquals("a longer old document", document.readText())
    }

    @Test
    fun `an old document that did not come back is reported as lost`() {
        provider.failingWrites = 4

        assertEquals(OldPdf.LOST, assertFailsWith<OldPdfNotKept> { pdf.replaceWith(newPdf) }.oldPdf)
    }

    @Test
    fun `an old document that cannot be read back is not reported as lost`() {
        provider.hidesAfterWrite = true
        provider.failingWrites = 4

        assertEquals(OldPdf.UNCERTAIN, assertFailsWith<OldPdfNotKept> { pdf.replaceWith(newPdf) }.oldPdf)
    }

    @Test
    fun `a failed write over a document that nobody can read is not cut and not called safe`() {
        provider.isReadable = false
        UnsyncedDisk.errors += OsConstants.ENOSPC

        assertEquals(OldPdf.UNCERTAIN, assertFailsWith<OldPdfNotKept> { pdf.replaceWith(newPdf) }.oldPdf)
        assertEquals(emptyList(), UnsyncedDisk.cuts)
    }

    @Test
    fun `a new document on a full phone is empty before the files app closes it`() {
        document.writeText("")
        UnsyncedDisk.errors += OsConstants.ENOSPC

        assertFailsWith<ErrnoException> { pdf.replaceWith(newPdf) }

        assertEquals(listOf(0L), UnsyncedDisk.cuts)
        assertEquals("", document.readText())
    }

    @Test
    fun `the same PDF again on a full phone is not called safe`() {
        newPdf.writeText(document.readText())
        UnsyncedDisk.errors += List(4) { OsConstants.ENOSPC }

        assertEquals(OldPdf.UNCERTAIN, assertFailsWith<OldPdfNotKept> { pdf.replaceWith(newPdf) }.oldPdf)
    }

    @Test
    fun `a document is not emptied when the copy of the old one is gone`() {
        provider.beforeWrite = { workFolder.listFiles().orEmpty().forEach { it.delete() } }
        UnsyncedDisk.errors += OsConstants.ENOSPC

        assertEquals(OldPdf.UNCERTAIN, assertFailsWith<OldPdfNotKept> { pdf.replaceWith(newPdf) }.oldPdf)

        assertEquals("new", document.readText())
    }

    @Test
    fun `a document is not emptied when the new PDF is gone`() {
        var writes = 0
        provider.beforeWrite = { writes++ }
        newPdf.delete()

        assertFailsWith<FileNotFoundException> { pdf.replaceWith(newPdf) }

        assertEquals(0, writes)
    }

    @Test
    fun `a files app that cuts the document and does not open it gets the old one back`() {
        provider.cutsWithoutOpening = 1

        assertFailsWith<FileNotFoundException> { pdf.replaceWith(newPdf) }

        assertEquals("a longer old document", document.readText())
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
    fun `a files app that stops before it deletes the empty document is asked again`() {
        document.writeText("")
        provider.deadDeletions = 1

        pdf.deleteIfEmpty()

        assertFalse(document.exists())
    }

    @Test
    fun `a cloud document whose download stops is not replaced and not deleted`() {
        provider.brokenDownload = "a longer"
        assertFailsWith<IOException> { pdf.replaceWith(newPdf) }

        provider.brokenDownload = ""
        assertFailsWith<IOException> { pdf.replaceWith(newPdf) }
        assertFailsWith<IOException> { pdf.deleteIfEmpty() }

        assertEquals("a longer old document", document.readText())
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
