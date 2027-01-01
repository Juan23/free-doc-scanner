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
import kotlin.concurrent.thread

class DraftsTest : StorageTest() {
    private val corners = listOf(Corner(0.0, 0.0), Corner(20.5, 0.0), Corner(20.0, 30.0), Corner(0.0, 30.0))
    private val clean = Filter(FilterKind.CLEAN, 1.0)
    private val crops = mutableListOf<String>()

    private val crop: CropPhoto = { shot, _, dest ->
        crops += shot.name
        dest.writeText("crop-${shot.readText()}")
    }
    private val draw: DrawFilter = { photo, _ -> "clean-${photo.readText()}".toByteArray() }
    private val failingDraw: DrawFilter = { _, _ -> throw IOException("no memory") }

    private fun accept(draft: Draft, text: String = "photo", replace: Int? = null) =
        acceptPage(documents, draft, put("cache/camera.jpg", text), corners, replace)

    private fun queue(draft: Draft, crop: CropPhoto = this.crop) = DraftQueue(draft, crop, draw) {}

    private fun finish(draft: Draft) = finishDraft(documents, draft, draw)

    private fun texts(scan: Scan) = scan.pages.map { it.readText() }

    private fun originals(scan: Scan) = scan.pages.map { originalOf(it).readText() }

    private fun manifest(name: String) = file("capture-draft/$name")

    private val shotUri = "file:///data/user/0/com.juan23.freedocscanner/files/capture-draft/3-1760000000123"

    private fun putExpoDraft(extra: String) {
        put("capture-draft/3-1760000000123-shot.jpg", "photo")
        put(
            "capture-draft/3.json",
            """{"revision":3,"scanId":"1760000000000","first":2,$extra"added":true,"pages":[{"shot":"$shotUri-shot.jpg",""" +
                """"corners":[{"x":0,"y":0},{"x":20.5,"y":0},{"x":20,"y":30},{"x":0,"y":30}],"output":"$shotUri-p1.jpg"}],""" +
                """"filter":{"kind":"gray","strength":1.5}}""",
        )
        put("scans/1760000000000/p1.jpg", "existing")
    }

    @Test fun `resumes and finishes a draft that the Expo app saved under another app folder`() {
        putExpoDraft(""""firstPosition":5,""")
        put("capture-draft/2.json", "obsolete")
        put("capture-draft/2-1750000000000-shot.jpg", "obsolete")
        val draft = readDraft(documents)!!
        assertEquals(listOf("3-1760000000123-shot.jpg", "3.json"), names("capture-draft"))
        assertEquals(Filter(FilterKind.GRAY, 1.5), draft.filter)
        assertEquals(corners, draft.pages.single().corners)
        assertEquals(5, draftPagePosition(draft, 0))
        queue(draft).start()
        val scan = finish(draft)
        assertEquals("1760000000000", scan.id)
        assertEquals(listOf("existing", "clean-crop-photo"), texts(scan))
        assertEquals("crop-photo", originalOf(scan.pages[1]).readText())
        assertFalse(file("capture-draft").exists())
    }

    @Test fun `publishes the pages that the Expo app had already cropped and filtered`() {
        putExpoDraft(""""finalizing":true,""")
        put("capture-draft/3-1760000000123-p1.jpg", "filtered")
        put("capture-draft/3-1760000000123-o1.jpg", "untouched")
        put("capture-draft/3-1760000000123-f1.json", """{"kind":"gray","strength":1.5}""")
        val draft = readDraft(documents)!!
        assertTrue(draft.finalizing)
        assertEquals(2, draftPagePosition(draft, 0))
        assertThrows(IOException::class.java) { accept(draft) }
        val scan = finishDraft(documents, draft, failingDraw)
        assertEquals(listOf("existing", "filtered"), texts(scan))
        assertEquals("untouched", originalOf(scan.pages[1]).readText())
        assertEquals(Filter(FilterKind.GRAY, 1.5), pageFilter(scan.pages[1]))
    }

    @Test fun `writes the manifest that the Expo app reads`() {
        val draft = newDraft(documents)
        val page = accept(draft)
        val json = JSONObject(manifest("1.json").readText())
        assertEquals(1, json.getInt("revision"))
        assertEquals(draft.scanId, json.get("scanId"))
        assertEquals(1, json.getInt("first"))
        assertEquals(1, json.getInt("firstPosition"))
        assertEquals(false, json.get("added"))
        assertEquals("clean", json.getJSONObject("filter").get("kind"))
        val stored = json.getJSONArray("pages").getJSONObject(0)
        assertEquals("file://${page.shot.path}", stored.get("shot"))
        assertEquals("file://${page.output.path}", stored.get("output"))
        assertEquals(20.5, stored.getJSONArray("corners").getJSONObject(1).getDouble("x"), 0.0)
        assertEquals(page.shot.name.removeSuffix("-shot.jpg"), page.output.name.removeSuffix("-p1.jpg"))
    }

    @Test fun `accepts durably before processing and keeps the filter the draft started with`() {
        val draft = newDraft(documents)
        accept(draft)
        file("cache/camera.jpg").delete()
        setDefaultFilter(documents, Filter(FilterKind.GRAY, 1.5))
        val resumed = readDraft(documents)!!
        assertEquals(draft, resumed)
        assertEquals(emptyList<String>(), crops)
        queue(resumed).start()
        val scan = finish(resumed)
        assertEquals(clean, pageFilter(scan.pages.single()))
        assertEquals(listOf("clean-crop-photo"), texts(scan))
        assertEquals(listOf("crop-photo"), originals(scan))
        assertNull(readDraft(documents))
        assertEquals(Filter(FilterKind.GRAY, 1.5), newDraft(documents).filter)
    }

    @Test fun `blocks a new scan while a manifest cannot be read and recovers it on retry`() {
        val draft = newDraft(documents)
        val first = accept(draft)
        val older = manifest("1.json").readText()
        val second = accept(draft)
        put("capture-draft/1.json", older)
        val saved = manifest("2.json").readText()
        put("capture-draft/2.json", saved.dropLast(5))
        val before = names("capture-draft")
        assertThrows(IOException::class.java) { readDraft(documents) }
        assertThrows(IOException::class.java) { newDraft(documents) }
        assertEquals(before, names("capture-draft"))

        put("capture-draft/2.json", saved)
        assertEquals(listOf(first, second), readDraft(documents)!!.pages)
        assertThrows(IOException::class.java) { newDraft(documents) }
        assertEquals(2, readDraft(documents)!!.pages.size)
    }

    @Test fun `keeps a draft whose folder cannot be listed`() {
        accept(newDraft(documents))
        file("capture-draft").setReadable(false)
        assertThrows(IOException::class.java) { newDraft(documents) }
        unlock(file("capture-draft"))
        assertEquals(1, readDraft(documents)!!.pages.size)
    }

    @Test fun `reads the tenth manifest as newer than the ninth`() {
        putExpoDraft("")
        val text = manifest("3.json").readText()
        manifest("3.json").delete()
        put("capture-draft/9.json", text.replace("\"revision\":3", "\"revision\":9"))
        put("capture-draft/10.json", text.replace("\"revision\":3", "\"revision\":10"))
        assertEquals(10, readDraft(documents)!!.revision)
    }

    @Test fun `keeps the previous pages when acceptance is interrupted`() {
        val draft = newDraft(documents)
        block("capture-draft/1.json")
        assertThrows(IOException::class.java) { accept(draft) }
        assertNull(readDraft(documents))
        assertEquals(emptyList<DraftPage>(), draft.pages)

        val first = accept(draft)
        block("capture-draft/2.json")
        assertThrows(IOException::class.java) { accept(draft) }
        assertEquals(listOf(first), readDraft(documents)!!.pages)
        assertEquals(listOf(first), draft.pages)
    }

    @Test fun `crops again after an interrupted crop before publishing the scan`() {
        val draft = newDraft(documents)
        val page = accept(draft)
        val blocker = block("capture-draft/${page.output.name}")
        val initial = queue(draft)
        initial.start()
        assertEquals(listOf(1), initial.failed())
        blocker.delete()

        val resumed = readDraft(documents)!!
        queue(resumed).start()
        assertEquals(listOf("clean-crop-photo"), texts(finish(resumed)))
    }

    @Test fun `crops one page at a time and retries a failed page without repeating successful work`() {
        val draft = newDraft(documents)
        accept(draft)
        accept(draft)
        var active = 0
        var peak = 0
        var calls = 0
        val queue = queue(draft) { _, _, dest ->
            peak = maxOf(peak, ++active)
            Thread.sleep(20)
            active--
            if (++calls == 1) throw IOException("crop failed")
            dest.writeText("crop")
        }
        listOf(thread { queue.start() }, thread { queue.start() }).forEach { it.join() }
        assertEquals(listOf(1), queue.failed())
        queue.retry()
        assertEquals(1, peak)
        assertEquals(3, calls)
        assertEquals(emptyList<Int>(), queue.failed())
        assertEquals(0, queue.pending())
    }

    private class FakePhoto(private val text: String) : ReviewedPhoto {
        var disposed = 0
        override fun crop(corners: List<Corner>, dest: File) = dest.writeText(text)
        override fun dispose() { disposed++ }
    }

    @Test fun `crops a freshly accepted page from the reviewed bitmap`() {
        val draft = newDraft(documents)
        val queue = queue(draft)
        val page = accept(draft)
        val photo = FakePhoto("reviewed-crop")
        queue.enqueue(page, photo)
        queue.start()
        assertEquals("clean-reviewed-crop", page.output.readText())
        assertEquals(emptyList<String>(), crops)
        assertEquals(1, photo.disposed)
    }

    @Test fun `pause releases the reviewed bitmap and a later start crops from the saved shot`() {
        val draft = newDraft(documents)
        val queue = queue(draft)
        val page = accept(draft)
        val photo = FakePhoto("reviewed-crop")
        queue.enqueue(page, photo)
        queue.pause()
        assertEquals(1, photo.disposed)
        assertEquals(1, queue.pending())
        queue.start()
        assertEquals("clean-crop-photo", page.output.readText())
    }

    @Test fun `saves later additions after a filter failure and retries at the same page numbers`() {
        put("scans/100/p3.jpg", "existing")
        put("scans/100/o3.jpg", "original")
        val draft = newDraft(documents, listScans(documents).single())
        accept(draft, "first")
        accept(draft, "second")
        DraftQueue(draft, crop, failingDraw) {}.start()
        var draws = 0
        val error = assertThrows(IOException::class.java) {
            finishDraft(documents, draft, { photo, filter -> if (++draws == 1) throw IOException("no memory") else draw(photo, filter) })
        }
        assertEquals("Could not filter page 2. Tap Finish scan to retry.", error.message)
        assertEquals(listOf("existing", "crop-first", "clean-crop-second"), texts(listScans(documents).single()))
        assertEquals("crop-second", file("scans/100/o5.jpg").readText())
        assertTrue(readDraft(documents)!!.finalizing)
        val scan = finish(readDraft(documents)!!)
        assertEquals(listOf("p3.jpg", "p4.jpg", "p5.jpg"), pageNames(scan))
        assertEquals(listOf("existing", "clean-crop-first", "clean-crop-second"), texts(scan))
        assertEquals(listOf("original", "crop-first", "crop-second"), originals(scan))
    }

    @Test fun `replaces a bad middle page without changing its neighbours and prunes the old source`() {
        val draft = newDraft(documents)
        for (text in listOf("first", "bad middle", "last")) accept(draft, text)
        val old = draft.pages[1].shot
        accept(draft, "replacement", replace = 1)
        assertEquals(3, readDraft(documents)!!.pages.size)
        assertFalse(old.exists())
        queue(draft).start()
        assertEquals(listOf("clean-crop-first", "clean-crop-replacement", "clean-crop-last"), texts(finish(draft)))
    }

    @Test fun `can reopen the accepted pages if publishing the save manifest is interrupted`() {
        val draft = newDraft(documents)
        val page = accept(draft)
        queue(draft).start()
        val blocker = block("capture-draft/2.json")
        assertThrows(IOException::class.java) { finish(draft) }
        blocker.delete()

        val resumed = readDraft(documents)!!
        assertEquals(listOf(page), resumed.pages)
        assertEquals(listOf("clean-crop-photo"), texts(finish(resumed)))
    }

    @Test fun `resumes a new scan after publishing its first page was interrupted`() {
        val draft = newDraft(documents)
        accept(draft)
        queue(draft).start()
        val blocker = block("scans/${draft.scanId}/p1.jpg")
        val error = assertThrows(IOException::class.java) { finish(draft) }
        assertEquals("Could not save page 1. Tap Finish scan to retry.", error.message)
        assertEquals(emptyList<Scan>(), listScans(documents))
        blocker.delete()
        val scan = finish(readDraft(documents)!!)
        assertEquals(draft.scanId, scan.id)
        assertEquals(listOf("clean-crop-photo"), texts(scan))
        assertEquals(listOf("crop-photo"), originals(scan))
    }

    @Test fun `resumes Add pages in capture order after a reorder, deletion and partial publication`() {
        for (n in 1..3) {
            put("scans/100/p$n.jpg", "existing-$n")
            put("scans/100/o$n.jpg", "untouched-$n")
        }
        val (_, second, third) = listScans(documents).single().pages
        editScanPage(documents, "100", second, PageEdit.MoveTo(0))
        editScanPage(documents, "100", third, PageEdit.Delete)
        val draft = newDraft(documents, listScans(documents).single())
        accept(draft, "third")
        accept(draft, "fourth")
        queue(draft).start()
        val blocker = block("scans/100/p4.jpg")
        val error = assertThrows(IOException::class.java) { finish(draft) }
        assertEquals("Could not save page 3. Tap Finish scan to retry.", error.message)
        assertEquals(listOf("p2.jpg", "p1.jpg", "p5.jpg"), pageNames(listScans(documents).single()))
        blocker.delete()
        val scan = finish(readDraft(documents)!!)
        assertEquals(listOf("p2.jpg", "p1.jpg", "p4.jpg", "p5.jpg"), pageNames(scan))
        assertEquals(listOf("existing-2", "existing-1", "clean-crop-third", "clean-crop-fourth"), texts(scan))
        assertEquals(listOf("untouched-2", "untouched-1", "crop-third", "crop-fourth"), originals(scan))
    }

    @Test fun `does not recreate a deleted Add pages target`() {
        put("scans/100/p1.jpg", "existing")
        val draft = newDraft(documents, listScans(documents).single())
        accept(draft)
        file("scans/100").deleteRecursively()
        assertThrows(IOException::class.java) { finish(draft) }
        assertFalse(file("scans/100").exists())
    }

    @Test fun `finishes without repairing unrelated scans in history`() {
        val draft = newDraft(documents)
        put("scans/100/p1.jpg", "older")
        put("scans/100/p1.jpg.tmp", "other write")
        accept(draft)
        queue(draft).start()
        assertEquals(1, finish(draft).pages.size)
        assertEquals("other write", file("scans/100/p1.jpg.tmp").readText())
    }

    @Test fun `publishes pages filtered during capture without filtering them again`() {
        val draft = newDraft(documents)
        val queue = queue(draft)
        for (text in listOf("first", "second")) {
            queue.enqueue(accept(draft, text), FakePhoto("crop-$text"))
            queue.start()
        }
        val scan = finishDraft(documents, readDraft(documents)!!, failingDraw)
        assertEquals(listOf("clean-crop-first", "clean-crop-second"), texts(scan))
        assertEquals(listOf("crop-first", "crop-second"), originals(scan))
    }

    private fun addFilteredPage(text: String): Draft {
        val draft = newDraft(documents, listScans(documents).single())
        accept(draft, text)
        queue(draft).start()
        return draft
    }

    @Test fun `keeps the untouched photo when saving a filtered page is interrupted and retried`() {
        put("scans/100/p1.jpg", "existing")
        val draft = addFilteredPage("new")
        val blocker = block("scans/100/p2.jpg")
        assertThrows(IOException::class.java) { finish(draft) }
        blocker.delete()
        finish(readDraft(documents)!!)
        assertEquals("clean-crop-new", file("scans/100/p2.jpg").readText())
        assertEquals("crop-new", file("scans/100/o2.jpg").readText())
    }

    @Test fun `replaces the photo left by a discarded save that used the same page number`() {
        put("scans/100/p1.jpg", "existing")
        val draft = addFilteredPage("old")
        val blocker = block("scans/100/p2.jpg")
        assertThrows(IOException::class.java) { finish(draft) }
        blocker.delete()
        discardDraft(documents)
        finish(addFilteredPage("new"))
        assertEquals("clean-crop-new", file("scans/100/p2.jpg").readText())
        assertEquals("crop-new", file("scans/100/o2.jpg").readText())
    }
}
