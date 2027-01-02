package com.juan23.freedocscanner

import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.navigation3.runtime.NavBackStack
import com.juan23.freedocscanner.scan.LibraryState
import com.juan23.freedocscanner.scan.Scan
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WithScanTest {
    @get:Rule val rule = createComposeRule()

    @Test fun `a deleted scan takes no more presses while its screen moves away`() {
        val detail = Place.Detail("1")
        val places = Places(NavBackStack(Place.Scans, detail))
        var state by mutableStateOf(LibraryState(scans = listOf(Scan("1", "Taxes", listOf(File("p1.jpg")))), isLoading = false))
        rule.setContent { WithScan(state, detail, places) { scan, isBusy -> Text("${scan.name}, busy: $isBusy") } }
        rule.onNodeWithText("Taxes, busy: false").assertIsDisplayed()

        state = LibraryState(isLoading = false)

        rule.onNodeWithText("Taxes, busy: true").assertIsDisplayed()
        assertEquals(listOf<Place>(Place.Scans), places.open)
    }
}
