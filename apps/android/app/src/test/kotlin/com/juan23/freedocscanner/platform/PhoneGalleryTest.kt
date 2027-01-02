package com.juan23.freedocscanner.platform

import android.os.Environment
import android.provider.MediaStore.MediaColumns
import android.system.ErrnoException
import android.system.OsConstants
import java.io.File
import java.io.IOException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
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
import org.robolectric.shadows.ShadowMediaScannerConnection

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], shadows = [UnsyncedDisk::class])
class PhoneGalleryTest {
    @get:Rule val folder = TemporaryFolder()

    private val gallery = PhoneGallery(RuntimeEnvironment.getApplication())
    private lateinit var store: MediaProvider
    private lateinit var page: File

    @After fun forgetErrors() = UnsyncedDisk.errors.clear()

    @Before
    fun setUp() {
        store = Robolectric.setupContentProvider(MediaProvider::class.java, "media")
        store.folder = folder.newFolder()
        page = folder.newFile().apply { writeText("page") }
    }

    @Test
    fun `adds a finished picture to the album`() {
        gallery.add(page, "Scan p1.jpg")

        val (id, picture) = store.pictures.entries.single()
        assertEquals("page", store.file(id).readText())
        assertEquals("Scan p1.jpg", picture.getAsString(MediaColumns.DISPLAY_NAME))
        assertEquals("image/jpeg", picture.getAsString(MediaColumns.MIME_TYPE))
        assertEquals("Pictures/Free Doc Scanner", picture.getAsString(MediaColumns.RELATIVE_PATH))
        assertEquals(0, picture.getAsInteger(MediaColumns.IS_PENDING))
    }

    @Test
    fun `leaves no broken picture when the phone is full`() {
        store.isFull = true

        assertFailsWith<IOException> { gallery.add(page, "Scan p1.jpg") }

        assertEquals(0, store.pictures.size)
    }

    @Test
    fun `leaves no broken picture when the phone reports only at the end that it is full`() {
        UnsyncedDisk.errors += OsConstants.ENOSPC

        assertFailsWith<ErrnoException> { gallery.add(page, "Scan p1.jpg") }

        assertEquals(0, store.pictures.size)
    }

    @Test
    @Config(sdk = [28])
    fun `leaves no broken picture when an old phone reports only at the end that it is full`() {
        UnsyncedDisk.errors += OsConstants.ENOSPC

        assertFailsWith<ErrnoException> { gallery.add(page, "Scan p1.jpg") }

        assertEquals(emptyList(), album.listFiles().orEmpty().toList())
    }

    @Test
    @Config(sdk = [28])
    fun `adds pictures to the album on an old phone and keeps those with the same name`() {
        gallery.add(page, "Scan p1.jpg")
        gallery.add(page.apply { writeText("other page") }, "Scan p1.jpg")

        val first = File(album, "Scan p1.jpg")
        val second = File(album, "Scan p1 (2).jpg")
        assertEquals(listOf("page", "other page"), listOf(first, second).map(File::readText))
        assertEquals(setOf(first.path, second.path), ShadowMediaScannerConnection.getSavedPaths())
    }

    @Test
    @Config(sdk = [28])
    fun `leaves no broken picture on an old phone`() {
        page.delete()

        assertFailsWith<IOException> { gallery.add(page, "Scan p1.jpg") }

        assertEquals(emptyList(), album.listFiles().orEmpty().toList())
    }

    @Suppress("DEPRECATION") // Android 9 and older keep the album in this folder.
    private val album
        get() = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Free Doc Scanner")
}
