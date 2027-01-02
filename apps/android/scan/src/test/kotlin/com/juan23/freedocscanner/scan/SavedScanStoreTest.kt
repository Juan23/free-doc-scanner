package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.TimeZone
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SavedScanStoreTest {
    @get:Rule val temporary = TemporaryFolder()
    private lateinit var root: File
    private lateinit var store: SavedScanStore

    @Before
    fun openStore() {
        root = File(temporary.root, "scans")
        store = SavedScanStore(root) { 500 }
    }

    @Test
    fun `scans come newest first and other folders are left out`() {
        save("99", "p1.jpg")
        save("1000", "p1.jpg")
        save("notes", "p1.jpg")
        assertEquals(listOf("1000", "99"), store.ids())
    }

    @Test
    fun `there are no scans before the first one`() = assertEquals(emptyList(), store.ids())

    @Test
    fun `pages follow their numbers, not their letters`() {
        save("100", "p10.jpg", "p2.jpg", "o2.jpg", "f2.json", "o2.cleaned")
        assertEquals(listOf("p2.jpg", "p10.jpg"), pages())
        assertNull(store.read("101"))
    }

    @Test
    fun `a moved page keeps its file and its new place`() {
        val page = save("100", "p1.jpg", "p2.jpg", "p3.jpg").resolve("p1.jpg")
        assertEquals(listOf("p2.jpg", "p3.jpg", "p1.jpg"), store.movePage("100", page, 2).pages.map(File::getName))
        assertEquals(listOf("p2.jpg", "p3.jpg", "p1.jpg"), pages())
    }

    @Test
    fun `a new page goes after a changed order`() {
        val folder = save("100", "p1.jpg", "p2.jpg")
        store.movePage("100", folder.resolve("p2.jpg"), 0)
        save("100", "p3.jpg")
        assertEquals(listOf("p2.jpg", "p1.jpg", "p3.jpg"), pages())
    }

    @Test
    fun `a deleted page takes all its files and its number is not used again`() {
        val folder = save("100", "p1.jpg", "p2.jpg", "o2.jpg", "f2.json")
        store.deletePage("100", folder.resolve("p2.jpg"))
        assertEquals(listOf("p1.jpg"), pages())
        assertEquals(setOf("p1.jpg", "pages-1.json"), folder.list()!!.toSet())
        assertEquals(3, store.nextPageNumber("100"))
    }

    @Test
    fun `files that outlive a deleted page do not bring it back`() {
        val folder = save("100", "p1.jpg", "p2.jpg")
        store.deletePage("100", folder.resolve("p2.jpg"))
        save("100", "p2.jpg", "o2.jpg", "p2.jpg.rotate")
        assertEquals(listOf("p1.jpg"), pages())
        assertFalse(folder.resolve("o2.jpg").exists())
    }

    @Test
    fun `a page order that was cut off falls back to the one before`() {
        val folder = save("100", "p1.jpg", "p2.jpg")
        folder.resolve("pages-4.json").writeText("""{"order":[2,1],"removed":[]}""")
        folder.resolve("pages-5.json").writeText("""{"order":[1""")
        assertEquals(listOf("p2.jpg", "p1.jpg"), pages())
        store.movePage("100", folder.resolve("p1.jpg"), 0)
        assertEquals(listOf("p1.jpg", "p2.jpg"), pages())
    }

    @Test
    fun `the tenth page order is newer than the ninth`() {
        val folder = save("100", "p1.jpg", "p2.jpg", "p3.jpg")
        folder.resolve("pages-9.json").writeText("""{"order":[1,2,3],"removed":[]}""")
        folder.resolve("pages-10.json").writeText("""{"order":[3,1],"removed":[2]}""")
        assertEquals(listOf("p3.jpg", "p1.jpg"), pages())
    }

    @Test
    fun `a deletion that cannot be recorded keeps the page and its files`() {
        val folder = save("100", "p1.jpg", "p2.jpg", "o2.jpg", "f2.json")
        store.movePage("100", folder.resolve("p2.jpg"), 0)
        val blocked = folder.resolve("pages-2.json.part").block()
        assertFailsWith<IOException> { store.deletePage("100", folder.resolve("p2.jpg")) }
        assertEquals(listOf("p2.jpg", "p1.jpg"), pages())
        assertTrue(folder.resolve("o2.jpg").exists() && folder.resolve("f2.json").exists())

        blocked.deleteRecursively()
        store.deletePage("100", folder.resolve("p2.jpg"))
        assertEquals(listOf("p1.jpg"), pages())
    }

    @Test
    fun `a replacement that lost its page becomes the page, and others are dropped`() {
        val folder = save("100", "p1.jpg.tmp", "p2.jpg", "p2.jpg.tmp", "p3.jpg.part", "o1.jpg.tmp")
        assertEquals(listOf("p1.jpg", "p2.jpg"), pages())
        assertEquals("p2.jpg", folder.resolve("p2.jpg").readText())
        assertEquals(setOf("p1.jpg", "p2.jpg", "o1.jpg"), folder.list()!!.toSet())
    }

    @Test
    fun `a rotation that stopped halfway is finished`() {
        val folder = save("100", "p1.jpg", "o1.jpg", "p1.jpg.tmp", "o1.jpg.tmp", "p1.jpg.rotate")
        assertEquals(StoredScan(Scan("100", Scan.defaultName("100"), listOf(folder.resolve("p1.jpg")))), store.read("100"))
        assertEquals("p1.jpg.tmp", folder.resolve("p1.jpg").readText())
        assertEquals("o1.jpg.tmp", folder.resolve("o1.jpg").readText())
    }

    @Test
    fun `a page whose rotation cannot finish stays hidden and keeps its number`() {
        val folder = save("100", "p1.jpg", "p2.jpg", "p2.jpg.rotate")
        val stored = assertNotNull(store.read("100"))
        assertEquals(listOf("p1.jpg"), stored.scan.pages.map(File::getName))
        assertTrue(stored.hasHiddenPages)
        assertEquals(3, store.nextPageNumber("100"))
        assertFailsWith<IOException> { store.movePage("100", folder.resolve("p1.jpg"), 0) }
    }

    @Test
    fun `a page hidden by its rotation comes back turned once the rotation can finish`() {
        val folder = save("100", "p1.jpg", "p2.jpg.tmp", "p2.jpg.rotate", "o2.jpg")
        val blocked = folder.resolve("p2.jpg").block()
        assertEquals(listOf("p1.jpg"), pages())

        blocked.deleteRecursively()
        assertEquals(listOf("p1.jpg", "p2.jpg"), pages())
        assertEquals("p2.jpg.tmp", folder.resolve("p2.jpg").readText())
        assertEquals("o2.jpg", folder.resolve("o2.jpg").readText())
        assertEquals(setOf("p1.jpg", "p2.jpg", "o2.jpg"), folder.list()!!.toSet())
    }

    @Test
    fun `a leftover that cannot be deleted does not hide the scan`() {
        save("100", "p1.jpg").resolve("p1.jpg.tmp").block()
        assertEquals(listOf("p1.jpg"), pages())
    }

    @Test
    fun `a scan is named by its local time in digits that every phone can read`() {
        val (zone, language) = TimeZone.getDefault() to Locale.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Manila"))
            for (tag in listOf("en-US", "th-TH-u-ca-buddhist", "ar-EG-u-nu-arab")) {
                Locale.setDefault(Locale.forLanguageTag(tag))
                assertEquals("Scan 2025-10-09 16.53", Scan.defaultName("1760000000000"), tag)
            }
        } finally {
            TimeZone.setDefault(zone)
            Locale.setDefault(language)
        }
    }

    @Test
    fun `a rename that fails keeps the name before`() {
        val folder = save("100", "p1.jpg")
        store.rename("100", "Tax")
        folder.resolve("name.json.part").block()
        assertFailsWith<IOException> { store.rename("100", "Rent") }
        assertEquals("Tax", store.read("100")?.scan?.name)
    }

    @Test
    fun `a damaged name shows the date and does not lose the scan`() {
        val name = save("100", "p1.jpg").resolve("name.json")
        for (text in listOf("", "\"Tax rec", "Tax receipts", "42", "null", "\"  \"", "{}")) {
            name.writeText(text)
            assertEquals(Scan.defaultName("100"), store.read("100")?.scan?.name, text)
        }
    }

    @Test
    fun `a name stays until a blank name brings the date back`() {
        save("100", "p1.jpg").resolve("name.previous.json").writeText("\"Old\"")
        assertEquals("Rent \"May\"", store.rename("100", "  Rent \"May\" ").name)
        assertEquals("Rent \"May\"", store.read("100")?.scan?.name)
        store.rename("100", " ")
        assertEquals(Scan.defaultName("100"), store.read("100")?.scan?.name)
    }

    @Test
    fun `a long name is cut without half an emoji`() {
        save("100", "p1.jpg")
        assertEquals("a".repeat(55), store.rename("100", "a".repeat(55) + "😀").name)
    }

    @Test
    fun `a name from a rename that the old app did not finish is kept`() {
        save("100", "p1.jpg").resolve("name.previous.json").writeText("\"Tax\"")
        assertEquals("Tax", store.read("100")?.scan?.name)
    }

    @Test
    fun `a new scan never takes the folder of another`() {
        assertEquals("500", store.newId())
        save("500", "p1.jpg")
        assertEquals("501", store.newId())
    }

    @Test
    fun `a deleted scan is gone`() {
        save("100", "p1.jpg")
        store.delete("100")
        assertEquals(emptyList(), store.ids())
        store.delete("100")
    }

    private fun pages() = store.read("100")?.scan?.pages?.map(File::getName)

    /** Each file holds its own name. */
    private fun save(id: String, vararg files: String): File =
        File(root, id).apply { mkdirs() }.also { folder -> files.forEach { folder.resolve(it).writeText(it) } }
}
