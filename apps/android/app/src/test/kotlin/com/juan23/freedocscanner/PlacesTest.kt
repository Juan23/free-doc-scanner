package com.juan23.freedocscanner

import androidx.navigation3.runtime.NavBackStack
import com.juan23.freedocscanner.scan.CaptureEnd
import com.juan23.freedocscanner.scan.Scan
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

class PlacesTest {
    private val detail = Place.Detail("1")
    private val places = Places(NavBackStack(Place.Scans))

    private fun saved(pages: Int, addedToScan: Boolean = false) =
        CaptureEnd.Saved(Scan("1", "", List(pages) { File("p$it.jpg") }), addedToScan)

    @Test
    fun `a new scan of one page opens in the page editor`() {
        places.showSaved(saved(pages = 1))
        assertEquals(listOf(Place.Scans, detail, Place.Editor("1", firstPage = 0, isNewScan = true)), places.open)
    }

    @Test
    fun `a new scan of more pages opens on its pages`() {
        places.showSaved(saved(pages = 2))
        assertEquals(listOf(Place.Scans, detail), places.open)
    }

    @Test
    fun `pages added to a scan show in that scan once`() {
        places.open(Place.Scans, detail)
        places.showSaved(saved(pages = 1, addedToScan = true))
        assertEquals(listOf(Place.Scans, detail), places.open)
    }

    @Test
    fun `a double tap opens and closes one screen`() {
        repeat(2) { places.open(Place.Scans, detail) }
        places.open(detail, Place.ManagePages("1"))
        repeat(2) { places.close(Place.ManagePages("1")) }
        assertEquals(listOf(Place.Scans, detail), places.open)
    }

    @Test
    fun `the first screen stays when the user goes back`() {
        places.close(Place.Scans)
        assertEquals(listOf<Place>(Place.Scans), places.open)
    }

    @Test
    fun `a deleted scan closes all of its screens`() {
        places.open(Place.Scans, detail)
        places.open(detail, Place.ManagePages("1"))
        places.closeScan("1")
        assertEquals(listOf<Place>(Place.Scans), places.open)
    }
}
