package com.juan23.freedocscanner

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSerializable
import androidx.navigation3.runtime.NavBackStack
import androidx.navigation3.runtime.NavKey
import androidx.navigation3.runtime.serialization.NavBackStackSerializer
import com.juan23.freedocscanner.scan.CaptureEnd
import kotlinx.serialization.Serializable

/** The screens outside the camera. */
@Serializable
sealed interface Place : NavKey {
    @Serializable
    data object Scans : Place

    @Serializable
    sealed interface InScan : Place {
        val scanId: String
    }

    @Serializable
    data class Detail(override val scanId: String) : InScan

    @Serializable
    data class ManagePages(override val scanId: String) : InScan

    /** [firstPage] is an index from 0. */
    @Serializable
    data class Editor(override val scanId: String, val firstPage: Int, val isNewScan: Boolean) : InScan
}

/** The open screens. The top one is last. */
@Stable
class Places(private val stack: NavBackStack<Place>) {
    val open: List<Place> get() = stack

    /** Does nothing when [from] is not the top screen any more, as after a double tap. */
    fun open(from: Place, to: Place) {
        if (stack.last() == from) stack.add(to)
    }

    fun close(place: Place = stack.last()) {
        if (stack.size > 1 && stack.last() == place) stack.removeAt(stack.lastIndex)
    }

    fun closeScan(id: String) {
        stack.removeAll { it is Place.InScan && it.scanId == id }
    }

    /** A new scan of one page opens in the page editor, above its detail screen. */
    fun showSaved(saved: CaptureEnd.Saved) {
        stack.retainAll { it == Place.Scans }
        stack.add(Place.Detail(saved.scan.id))
        if (!saved.addedToScan && saved.scan.pages.size == 1) {
            stack.add(Place.Editor(saved.scan.id, firstPage = 0, isNewScan = true))
        }
    }
}

@Composable
fun rememberPlaces(): Places {
    val stack = rememberSerializable(serializer = NavBackStackSerializer(Place.serializer())) { NavBackStack(Place.Scans) }
    return remember(stack) { Places(stack) }
}
