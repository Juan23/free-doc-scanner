package com.juan23.freedocscanner.storage

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.util.Date
import java.util.GregorianCalendar
import java.util.Locale

class ScansTest : StorageTest() {
    private fun putScan(id: String, vararg files: String) {
        file("scans/$id").mkdirs()
        for (name in files) put("scans/$id/$name")
    }

    private fun page(id: String, name: String) = file("scans/$id/$name")

    private fun onlyScan() = listScans(documents).single()

    private fun localDate(year: Int, month: Int, day: Int, hour: Int, minute: Int): Date =
        GregorianCalendar(year, month - 1, day, hour, minute).time

    @Test fun `lists newest first and names each scan from its id`() {
        assertEquals(emptyList<Scan>(), listScans(documents))
        putScan("999999999999", "p1.jpg")
        putScan("1760000000000", "p1.jpg")
        assertEquals(
            listOf(
                Scan("1760000000000", "Scan 2025-10-09 08.53", listOf(page("1760000000000", "p1.jpg"))),
                Scan("999999999999", "Scan 2001-09-09 01.46", listOf(page("999999999999", "p1.jpg"))),
            ),
            listScans(documents),
        )
    }

    @Test fun `reads each batch of six only when asked and skips an unreadable folder`() {
        for (i in 1..20) {
            putScan("$i", "p1.jpg")
            put("scans/$i/name.json", "\"Receipt $i\"")
        }
        file("scans/20").setReadable(false)
        val batches = listScanBatches(documents).iterator()
        assertEquals((19 downTo 15).map { "Receipt $it" }, batches.next().map { it.name })
        put("scans/14/name.json", "\"Renamed later\"")
        val rest = batches.asSequence().toList()
        assertEquals(listOf(6, 6, 2), rest.map { it.size })
        assertEquals(listOf("Renamed later") + (13 downTo 1).map { "Receipt $it" }, rest.flatten().map { it.name })
    }

    @Test fun `reopens a renamed scan under the same identity with its original and pages intact`() {
        putScan("100", "p1.jpg", "o1.jpg", "p2.jpg")
        val before = onlyScan()
        assertEquals("Tax \"receipts\" é/1", renameScan(documents, before, "  Tax \"receipts\" é/1  "))

        assertEquals(before.copy(name = "Tax \"receipts\" é/1"), onlyScan())
        assertEquals("img-o1.jpg", heldPhoto(before.pages[0]).readText())
        assertEquals(listOf("img-p1.jpg", "img-p2.jpg"), before.pages.map { it.readText() })
    }

    @Test fun `keeps the timestamp name when publishing a first name fails`() {
        putScan("100", "p1.jpg")
        val before = onlyScan()
        val blocker = block("scans/100/name.json")
        assertThrows(IOException::class.java) { renameScan(documents, before, "Unpublished") }
        blocker.delete()
        assertEquals(before, onlyScan())
    }

    @Test fun `reads the previous name after an interrupted rename, then accepts a blank reset`() {
        putScan("100", "p1.jpg")
        val unnamed = onlyScan()
        put("scans/100/name.previous.json", "\"Receipts 📄\"")
        put("scans/100/name.json.tmp", "\"Still unpublished\"")
        assertEquals("Receipts 📄", onlyScan().name)

        renameScan(documents, unnamed, "Second")
        renameScan(documents, unnamed, "Third")
        assertEquals("Third", onlyScan().name)
        assertEquals("\"Second\"", page("100", "name.previous.json").readText())
        assertEquals(unnamed.name, renameScan(documents, unnamed, "   "))
        assertEquals(unnamed, onlyScan())
    }

    @Test fun `cuts a long name without splitting an emoji`() {
        putScan("100", "p1.jpg")
        renameScan(documents, onlyScan(), "📄".repeat(100))
        assertEquals("📄".repeat(28), onlyScan().name)
        renameScan(documents, onlyScan(), "a" + "📄".repeat(100))
        assertEquals("a" + "📄".repeat(27), onlyScan().name)
    }

    @Test fun `shows the timestamp when the stored name is not a JSON string`() {
        putScan("1760000000000", "p1.jpg")
        for (text in listOf("", "\"Tax rec", "Tax receipts", "42", "null", "\"  \"", "{}")) {
            put("scans/1760000000000/name.json", text)
            assertEquals(text, "Scan 2025-10-09 08.53", onlyScan().name)
        }
    }

    @Test fun `orders pages numerically and skips empty or non-numeric folders`() {
        putScan("5", "p10.jpg", "p2.jpg", "p1.jpg")
        putScan("6")
        putScan("abc", "p1.jpg")
        put("scans/stray.txt")
        val scan = onlyScan()
        assertEquals("5", scan.id)
        assertEquals(listOf("p1.jpg", "p2.jpg", "p10.jpg"), pageNames(scan))
    }

    @Test fun `reads the order and removals that the Expo app saved, and appends new pages`() {
        putScan("5", "p1.jpg", "p2.jpg", "p3.jpg", "p4.jpg", "p5.jpg", "p10.jpg")
        put("scans/5/pages-9.json", """{"order":[1,2,3],"removed":[]}""")
        put("scans/5/pages-10.json", """{"order":[3,1],"removed":[2]}""")
        assertEquals(listOf("p3.jpg", "p1.jpg", "p4.jpg", "p5.jpg", "p10.jpg"), pageNames(onlyScan()))
        assertEquals(11, nextPageNumber(documents, "5"))
    }

    @Test fun `uses the previous order when the newest one is incomplete`() {
        putScan("5", "p1.jpg", "p2.jpg")
        put("scans/5/pages-1.json", """{"order":[2,1],"removed":[]}""")
        put("scans/5/pages-2.json", """{"order":[1,""")
        assertEquals(listOf("p2.jpg", "p1.jpg"), pageNames(onlyScan()))
    }

    @Test fun `writes the order in the JSON that the Expo app reads`() {
        putScan("5", "p1.jpg", "p2.jpg", "p3.jpg")
        editScanPage(documents, "5", page("5", "p3.jpg"), PageEdit.MoveTo(0))
        editScanPage(documents, "5", page("5", "p1.jpg"), PageEdit.Delete)
        assertEquals(listOf("p2.jpg", "p3.jpg", "pages-2.json"), names("scans/5"))
        val layout = JSONObject(page("5", "pages-2.json").readText())
        assertEquals("[3,2]", layout.getJSONArray("order").toString())
        assertEquals("[1]", layout.getJSONArray("removed").toString())
    }

    @Test fun `keeps the edited order and page identities on reload, even when deleted files survive`() {
        putScan("5", "p1.jpg", "o1.jpg", "f1.json", "p2.jpg", "p3.jpg", "o3.jpg", "f3.json")
        val (first, second, third) = onlyScan().pages
        editScanPage(documents, "5", third, PageEdit.MoveTo(1))
        assertEquals(listOf(first, third, second), onlyScan().pages)
        assertEquals(listOf(third, second), editScanPage(documents, "5", first, PageEdit.Delete).pages)
        putScan("5", "p1.jpg", "o1.jpg", "f1.json")
        lock(file("scans/5"))
        assertEquals(listOf(third, second), onlyScan().pages)
        unlock(file("scans/5"))
        assertEquals(listOf(third, second), onlyScan().pages)
        assertEquals(page("5", "o3.jpg"), heldPhoto(third))
        assertEquals(listOf("f3.json", "o3.jpg", "p2.jpg", "p3.jpg", "pages-2.json"), names("scans/5"))
    }

    @Test fun `keeps the previous order and source files when publishing a deletion fails`() {
        putScan("5", "p1.jpg", "p2.jpg", "o2.jpg", "f2.json")
        val (first, second) = onlyScan().pages
        editScanPage(documents, "5", second, PageEdit.MoveTo(0))
        val blocker = block("scans/5/pages-2.json")
        assertThrows(IOException::class.java) { editScanPage(documents, "5", second, PageEdit.Delete) }
        assertEquals(listOf(second, first), onlyScan().pages)
        assertEquals(page("5", "o2.jpg"), heldPhoto(second))
        blocker.delete()
        assertEquals(listOf(first), editScanPage(documents, "5", second, PageEdit.Delete).pages)
        assertEquals(3, nextPageNumber(documents, "5"))
    }

    @Test fun `does not delete the last page`() {
        putScan("5", "p1.jpg")
        assertThrows(IOException::class.java) { editScanPage(documents, "5", page("5", "p1.jpg"), PageEdit.Delete) }
        assertEquals(listOf("p1.jpg"), names("scans/5"))
    }

    @Test fun `moves a page several places at once and keeps that order on reload`() {
        putScan("5", "p1.jpg", "p2.jpg", "p3.jpg", "p4.jpg")
        val (first, second, third, fourth) = onlyScan().pages
        assertEquals(listOf(second, third, first, fourth), editScanPage(documents, "5", first, PageEdit.MoveTo(2)).pages)
        editScanPage(documents, "5", fourth, PageEdit.MoveTo(0))
        assertEquals(listOf(fourth, second, third, first), onlyScan().pages)
    }

    @Test fun `puts back a page killed mid-replace and drops replacements cut short`() {
        putScan("5", "p1.jpg", "p1.jpg.tmp", "p2.jpg.tmp")
        assertEquals(listOf("p1.jpg", "p2.jpg"), pageNames(onlyScan()))
        assertEquals("img-p1.jpg", page("5", "p1.jpg").readText())
        assertEquals("img-p2.jpg.tmp", page("5", "p2.jpg").readText())
        assertEquals(listOf("p1.jpg", "p2.jpg"), names("scans/5"))
    }

    @Test fun `retries an interrupted rotation recovery without publishing a partial page`() {
        putScan("5", "p3.jpg", "p3.jpg.tmp", "p3.jpg.rotate", "o3.jpg", "p1.jpg", "p2.jpg")
        val dir = file("scans/5")
        lock(dir)
        assertEquals(listOf("p1.jpg", "p2.jpg"), pageNames(onlyScan()))
        assertEquals(4, nextPageNumber(documents, "5"))
        assertThrows(IOException::class.java) { editScanPage(documents, "5", page("5", "p1.jpg"), PageEdit.MoveTo(1)) }
        put("scans/5/p3.jpg", "partial copy")
        unlock(dir)

        assertEquals(listOf("p1.jpg", "p2.jpg", "p3.jpg"), pageNames(onlyScan()))
        assertEquals("img-p3.jpg.tmp", page("5", "p3.jpg").readText())
        assertEquals("img-o3.jpg", heldPhoto(page("5", "p3.jpg")).readText())
        assertEquals(listOf("o3.jpg", "p1.jpg", "p2.jpg", "p3.jpg"), names("scans/5"))
    }

    @Test fun `finishes a rotation stopped after the old original was deleted`() {
        putScan("5", "p1.jpg", "p1.jpg.tmp", "p1.jpg.rotate", "o1.jpg.tmp")
        assertEquals(listOf("p1.jpg"), pageNames(onlyScan()))
        assertEquals("img-p1.jpg.tmp", page("5", "p1.jpg").readText())
        assertEquals("img-o1.jpg.tmp", page("5", "o1.jpg").readText())
        assertEquals(listOf("o1.jpg", "p1.jpg"), names("scans/5"))
    }

    @Test fun `reports an unfinished rotation when its only page is hidden from history`() {
        putScan("6", "p1.jpg", "p1.jpg.tmp", "p1.jpg.rotate", "o1.jpg")
        putScan("5", "p1.jpg")
        putScan("4")
        var reports = 0
        lock(file("scans/6"))
        assertEquals(listOf("5"), listScans(documents) { reports++ }.map { it.id })
        assertEquals(1, reports)
        assertEquals(2, nextPageNumber(documents, "6"))
        assertTrue(page("6", "p1.jpg.rotate").isFile)

        unlock(file("scans/6"))
        assertEquals(listOf("6", "5"), listScans(documents) { reports++ }.map { it.id })
        assertEquals(1, reports)
    }

    @Test fun `cleans up pending rotation files for a deleted page without restoring it`() {
        putScan("5", "p1.jpg", "p1.jpg.tmp", "p1.jpg.rotate", "o1.jpg.tmp", "p2.jpg")
        put("scans/5/pages-1.json", """{"order":[2],"removed":[1]}""")
        lock(file("scans/5"))
        assertEquals(listOf("p2.jpg"), pageNames(onlyScan()))
        assertFalse(page("5", "o1.jpg").exists())
        unlock(file("scans/5"))
        assertEquals(listOf("p2.jpg"), pageNames(onlyScan()))
        assertEquals(listOf("p2.jpg", "pages-1.json"), names("scans/5"))
    }

    @Test fun `still lists a scan whose leftover replacement cannot be removed`() {
        putScan("5", "p1.jpg", "p1.jpg.tmp")
        lock(file("scans/5"))
        assertEquals(listOf("p1.jpg"), pageNames(onlyScan()))
    }

    @Test fun `puts back an original killed mid-replace and drops a copy cut short`() {
        putScan("5", "p1.jpg", "o1.jpg.tmp", "o2.jpg", "o2.jpg.tmp")
        assertEquals(listOf("p1.jpg"), pageNames(onlyScan()))
        assertEquals("img-o1.jpg.tmp", page("5", "o1.jpg").readText())
        assertEquals("img-o2.jpg", page("5", "o2.jpg").readText())
        assertEquals(listOf("o1.jpg", "o2.jpg", "p1.jpg"), names("scans/5"))

        keepOriginal(page("5", "p1.jpg"))
        assertEquals("img-o1.jpg.tmp", page("5", "o1.jpg").readText())
    }

    @Test fun `deletes a first original copy and never makes the original from it`() {
        putScan("5", "p1.jpg", "o1.jpg.part")
        assertEquals(listOf("p1.jpg"), pageNames(onlyScan()))
        assertEquals(listOf("p1.jpg"), names("scans/5"))

        keepOriginal(page("5", "p1.jpg"))
        assertEquals("img-p1.jpg", page("5", "o1.jpg").readText())
    }

    @Test fun `does not list a first JPEG whose publication is interrupted`() {
        putScan("5", "p1.jpg")
        val blocker = block("scans/5/p2.jpg")
        assertThrows(IOException::class.java) { copyNewPage(page("5", "p1.jpg"), page("5", "p2.jpg")) }
        assertEquals("img-p1.jpg", page("5", "p2.jpg.part").readText())
        blocker.delete()
        assertEquals(listOf("p1.jpg"), pageNames(onlyScan()))
        assertEquals(listOf("p1.jpg"), names("scans/5"))
    }

    @Test fun `writes the first original copy as part and drops it when the rename fails`() {
        putScan("5", "p1.jpg")
        val blocker = block("scans/5/o1.jpg")
        assertThrows(IOException::class.java) { keepOriginal(page("5", "p1.jpg")) }
        blocker.delete()
        assertEquals(listOf("o1.jpg.part", "p1.jpg"), names("scans/5"))

        listScans(documents)
        assertEquals(listOf("p1.jpg"), names("scans/5"))
        keepOriginal(page("5", "p1.jpg"))
        assertEquals("img-p1.jpg", page("5", "o1.jpg").readText())
    }

    @Test fun `ignores filter records and a cleaned file that an earlier build left`() {
        putScan("5", "p1.jpg", "o1.jpg", "f1.json", "o1.cleaned")
        assertEquals(listOf("p1.jpg"), pageNames(onlyScan()))
        assertEquals(listOf("f1.json", "o1.cleaned", "o1.jpg", "p1.jpg"), names("scans/5"))
    }

    @Test fun `holds the stored untouched photo, and the page when it has none`() {
        putScan("5", "p1.jpg", "p2.jpg", "o2.jpg")
        assertEquals(page("5", "p1.jpg"), heldPhoto(page("5", "p1.jpg")))
        assertEquals(page("5", "o2.jpg"), heldPhoto(page("5", "p2.jpg")))
        assertEquals(File("/cache/photo.jpg"), heldPhoto(File("/cache/photo.jpg")))
    }

    @Test fun `copies the page to its original once and never overwrites it`() {
        putScan("5", "p1.jpg")
        val page = page("5", "p1.jpg")
        assertTrue(keepOriginal(page))
        assertEquals("img-p1.jpg", page("5", "o1.jpg").readText())
        assertEquals("img-p1.jpg", page.readText())
        page.writeText("cleaned")
        assertFalse(keepOriginal(page))
        assertEquals("img-p1.jpg", page("5", "o1.jpg").readText())
        assertEquals(listOf("o1.jpg", "p1.jpg"), names("scans/5"))
    }

    private fun assertRecoversReplacement(replace: (original: File, page: File, beforeMove: () -> Unit) -> Unit) {
        putScan("5", "p1.jpg", "o1.jpg")
        val dir = file("scans/5")
        val page = page("5", "p1.jpg")
        assertThrows(IOException::class.java) {
            replace(page("5", "o1.jpg"), page) {
                page.delete()
                lock(dir)
            }
        }
        unlock(dir)
        assertEquals(listOf("o1.jpg", "p1.jpg.tmp"), names("scans/5"))
        assertEquals(listOf("p1.jpg"), pageNames(onlyScan()))
        assertEquals("img-o1.jpg", page.readText())
        assertEquals(listOf("o1.jpg", "p1.jpg"), names("scans/5"))
    }

    @Test fun `lists the complete copied replacement after publication is interrupted`() =
        assertRecoversReplacement { original, page, beforeMove -> copyPage(original, page, beforeMove) }

    @Test fun `lists the complete encoded replacement after publication is interrupted`() =
        assertRecoversReplacement { original, page, beforeMove -> replacePage(page, original.readBytes(), beforeMove) }

    @Test fun `keeps the page when its replacement could not be encoded`() {
        putScan("5", "p1.jpg")
        assertThrows(IOException::class.java) { replacePage(page("5", "p1.jpg"), ByteArray(0)) }
        assertEquals("img-p1.jpg", page("5", "p1.jpg").readText())
    }

    @Test fun `preserves an existing JPEG when publishing a first copy to the same page`() {
        putScan("5", "p1.jpg", "p2.jpg")
        assertThrows(IOException::class.java) { copyNewPage(page("5", "p1.jpg"), page("5", "p2.jpg")) }
        assertEquals(listOf("p1.jpg", "p2.jpg"), pageNames(onlyScan()))
        assertEquals("img-p2.jpg", page("5", "p2.jpg").readText())
    }

    @Test fun `copies over a page through a stale replacement`() {
        putScan("5", "p1.jpg", "o1.jpg", "p1.jpg.tmp")
        copyPage(page("5", "o1.jpg"), page("5", "p1.jpg"))
        assertEquals("img-o1.jpg", page("5", "p1.jpg").readText())
        assertEquals(listOf("o1.jpg", "p1.jpg"), names("scans/5"))
    }

    @Test fun `deletes a scan, accepts one already gone and reports a failed delete`() {
        putScan("5", "p1.jpg")
        val scan = onlyScan()
        lock(file("scans/5"))
        assertThrows(IOException::class.java) { deleteScan(documents, scan) }
        unlock(file("scans/5"))
        deleteScan(documents, scan)
        assertEquals(emptyList<String>(), names("scans"))
        deleteScan(documents, scan)
        assertNull(readHistoryScan(documents, "5"))
    }

    @Test fun `formats the scan name in local time, whatever the phone's language`() {
        val language = Locale.getDefault()
        try {
            for (locale in listOf(Locale.US, Locale("th", "TH"), Locale.forLanguageTag("ar-EG-u-nu-arab"))) {
                Locale.setDefault(locale)
                assertEquals("Scan 2026-11-03 09.05", scanName(localDate(2026, 11, 3, 9, 5)))
            }
        } finally {
            Locale.setDefault(language)
        }
    }

    @Test fun `shows an unnamed scan by its date and keeps a name the user chose`() {
        val now = localDate(2026, 12, 22, 18, 0)
        fun title(date: Date, name: String) = scanTitle(Scan(date.time.toString(), name, emptyList()), now)
        assertEquals("2 Dec, 09:05", title(localDate(2026, 12, 2, 9, 5), "Scan 2026-12-02 09.05"))
        assertEquals("31 Jan 2025, 23:40", title(localDate(2025, 1, 31, 23, 40), "Scan 2025-01-31 23.40"))
        assertEquals("Tax receipts", title(localDate(2026, 12, 2, 9, 5), "Tax receipts"))
    }
}
