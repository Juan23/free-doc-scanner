package com.juan23.freedocscanner.scan

import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The files that the Expo version leaves on a phone, which an update must open. */
class ExpoFilesTest {
    @get:Rule val phone = TemporaryFolder()

    @Test
    fun `an edited scan opens, and its unfinished pages are added`() = runTest {
        putEditedScan()
        putUnfinishedPages()
        put("filter", """{"kind":"gray","strength":0}""")
        val scans = SavedScanStore(File(phone.root, "scans"))
        val drafts = DraftStore(phone.root)

        val scan = assertNotNull(scans.read(SCAN)).scan
        assertEquals("""Café "receipts" 📄 / May""", scan.name)
        assertEquals(listOf("p4.jpg", "p1.jpg", "p2.jpg", "p5.jpg"), scan.pages.map(File::getName))
        val gray = Filter(FilterKind.GRAYSCALE, 1.35)
        assertEquals(
            listOf(null, Filter(FilterKind.CLEAN), gray, Filter(FilterKind.ORIGINAL)),
            scan.pages.map(PageFiles::filterOf),
        )
        assertEquals(Filter(FilterKind.GRAYSCALE, 0.0), DefaultFilter(phone.root).read())

        val draft = assertNotNull(drafts.read())
        val flow = CaptureFlow(this, StandardTestDispatcher(testScheduler), FakeEngine(), drafts, scans, draft)
        assertEquals(listOf(5, 6), flow.state.value.pages.map(CapturedPage::position))
        flow.finish()
        advanceUntilIdle()

        val saved = assertIs<CaptureEnd.Saved>(flow.state.value.end).scan
        assertEquals(listOf("p4.jpg", "p1.jpg", "p2.jpg", "p5.jpg", "p6.jpg", "p7.jpg"), saved.pages.map(File::getName))
        assertEquals(listOf("clean first", "clean@1.0 crop second"), saved.pages.takeLast(2).map(File::readText))
        assertEquals("crop first", File(phone.root, "scans/$SCAN/o6.jpg").readText())
    }

    private fun putEditedScan() {
        for (name in listOf("p1", "o1", "p2", "o2", "p4", "o5", "p5")) put("scans/$SCAN/$name.jpg", name)
        put("scans/$SCAN/f1.json", """{"kind":"clean","strength":1}""")
        put("scans/$SCAN/f2.json", """{"kind":"gray","strength":1.35}""")
        put("scans/$SCAN/f5.json", """{"kind":"original","strength":1}""")
        put("scans/$SCAN/name.json", """"Café \"receipts\" 📄 / May"""")
        put("scans/$SCAN/name.previous.json", """"Old name"""")
        put("scans/$SCAN/pages-4.json", """{"order":[4,1,2],"removed":[3]}""")
    }

    private fun putUnfinishedPages() {
        put("capture-draft/1-1795000100000-shot.jpg", "first")
        put("capture-draft/1-1795000100000-p1.jpg", "clean first")
        put("capture-draft/1-1795000100000-o1.jpg", "crop first")
        put("capture-draft/1-1795000100000-f1.json", """{"kind":"clean","strength":1}""")
        put("capture-draft/2-1795000200000-shot.jpg", "second")
        put("capture-draft/2-1795000200000-p1.jpg.part", "cro")
        put("capture-draft/3.part", """{"revision":3""")
        val folder = "file:///data/user/0/com.juan23.freedocscanner/files/capture-draft"
        val corners = """[{"x":0,"y":0},{"x":3024,"y":0},{"x":3024,"y":4032},{"x":0,"y":4032}]"""
        fun page(name: String) = """{"shot":"$folder/$name-shot.jpg","corners":$corners,"output":"$folder/$name-p1.jpg"}"""
        put(
            "capture-draft/2.json",
            """{"revision":2,"scanId":"$SCAN","first":6,"firstPosition":5,"added":true,"pages":""" +
                """[${page("1-1795000100000")},${page("2-1795000200000")}],"filter":{"kind":"clean","strength":1}}""",
        )
    }

    private fun put(path: String, text: String) =
        File(phone.root, path).apply { parentFile!!.mkdirs() }.writeText(text)

    private companion object {
        const val SCAN = "1795000000000"
    }
}
