package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DraftStoreTest {
    @get:Rule val phone = TemporaryFolder()

    private val drafts by lazy { DraftStore(phone.root) }
    private val draftFolder by lazy { File(phone.root, "capture-draft") }
    private val newDraft = Draft.forNewScan("100", Filter(FilterKind.GRAYSCALE, 1.5))

    private fun photo(content: String) = phone.newFile().apply { writeText(content) }

    private fun draftOf(vararg photos: String) =
        photos.fold(newDraft) { draft, content -> drafts.accept(draft, photo(content), PAGE) }

    private val Draft.photos get() = pages.map { it.shot.readText() }

    @Test
    fun `an accepted photo survives the loss of the camera file`() {
        val camera = photo("page")
        val accepted = drafts.accept(newDraft, camera, PAGE)
        camera.delete()

        val saved = DraftStore(phone.root).read()
        assertEquals(accepted, saved)
        assertEquals(listOf("page"), saved?.photos)
    }

    @Test
    fun `a retake replaces its page and removes the old photo`() {
        val draft = draftOf("first", "blurred", "last")
        val retaken = drafts.accept(draft, photo("sharp"), PAGE, replacing = 1)

        assertEquals(listOf("first", "sharp", "last"), retaken.photos)
        assertEquals(retaken, drafts.read())
        assertFalse(draft.pages[1].shot.exists())
    }

    @Test
    fun `a photo that cannot be stored leaves the draft as it was`() {
        val draft = draftOf("first")
        assertFailsWith<Exception> { drafts.accept(draft, File(phone.root, "missing.jpg"), PAGE) }

        assertEquals(draft, drafts.read())
        assertEquals(listOf("first"), draft.photos)
    }

    @Test
    fun `a page whose record cannot be published leaves the draft as it was`() {
        val draft = draftOf("first")
        val blocked = File(draftFolder, "2.json").block()
        assertFailsWith<IOException> { drafts.accept(draft, photo("second"), PAGE) }

        blocked.deleteRecursively()
        assertEquals(draft, drafts.read())
        assertEquals(listOf("first"), draft.photos)
        assertEquals(listOf("first", "second"), drafts.accept(draft, photo("second"), PAGE).photos)
    }

    @Test
    fun `the tenth record is newer than the ninth`() {
        draftOf("first")
        val record = File(draftFolder, "1.json").readText()
        for (revision in listOf(9, 10)) {
            File(draftFolder, "$revision.json").writeText(record.replace("\"revision\":1", "\"revision\":$revision"))
        }
        assertEquals(10, drafts.read()?.revision)
    }

    @Test
    fun `a draft that cannot be listed is not taken for no draft`() {
        draftFolder.createNewFile()
        assertFailsWith<UnreadableDraftException> { drafts.read() }
    }

    @Test
    fun `an unreadable newest record is never replaced by an older one`() {
        draftOf("first", "second")
        File(draftFolder, "1.json").writeText(File(draftFolder, "2.json").readText())
        File(draftFolder, "2.json").writeText("{")

        assertFailsWith<UnreadableDraftException> { drafts.read() }
    }

    @Test
    fun `discard removes an unreadable draft`() {
        draftOf("first")
        File(draftFolder, "1.json").writeText("{")
        drafts.discard()

        assertNull(drafts.read())
        assertFalse(draftFolder.exists())
    }

    @Test
    fun `reads a draft that the old app saved`() {
        draftFolder.mkdirs()
        File(draftFolder, "3-1700000000000-shot.jpg").writeText("old")
        File(draftFolder, "3.json").writeText(
            """
            {"revision":3,"scanId":"1699999999999","first":4,"added":true,"pages":[{
              "shot":"file:///data/user/0/com.juan23.freedocscanner/files/capture-draft/3-1700000000000-shot.jpg",
              "corners":[{"x":0,"y":0},{"x":20.5,"y":0},{"x":20,"y":30},{"x":0,"y":30}],
              "output":"file:///data/user/0/com.juan23.freedocscanner/files/capture-draft/3-1700000000000-p1.jpg"}],
             "filter":{"kind":"gray","strength":1},"finalizing":true}
            """,
        )

        val page = DraftPage(
            shot = File(draftFolder, "3-1700000000000-shot.jpg"),
            corners = Quad(listOf(Point(0.0, 0.0), Point(20.5, 0.0), Point(20.0, 30.0), Point(0.0, 30.0))),
            output = File(draftFolder, "3-1700000000000-p1.jpg"),
        )
        val expected = Draft(
            revision = 3,
            scanId = "1699999999999",
            firstFileNumber = 4,
            firstPosition = 4,
            addsToScan = true,
            pages = listOf(page),
            filter = Filter(FilterKind.GRAYSCALE),
            isSaving = true,
        )
        assertEquals(expected, drafts.read())
        assertEquals(listOf("old"), drafts.read()?.photos)
    }
}
