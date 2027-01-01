package com.juan23.freedocscanner

import androidx.compose.runtime.Composable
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

@Composable
fun rememberPlaces(): NavBackStack<Place> =
    rememberSerializable(serializer = NavBackStackSerializer(Place.serializer())) { NavBackStack(Place.Scans) }

/** Does nothing when [from] is not the top screen any more, as after a double tap. */
fun MutableList<Place>.open(from: Place, to: Place) {
    if (last() == from) add(to)
}

fun MutableList<Place>.close(place: Place) {
    if (size > 1 && last() == place) removeAt(lastIndex)
}

fun MutableList<Place>.closeScan(id: String) {
    removeAll { it is Place.InScan && it.scanId == id }
}

/** A new scan of one page opens in the page editor, above its detail screen. */
fun MutableList<Place>.showSaved(saved: CaptureEnd.Saved) {
    retainAll { it == Place.Scans }
    add(Place.Detail(saved.scan.id))
    if (!saved.addedToScan && saved.scan.pages.size == 1) add(Place.Editor(saved.scan.id, firstPage = 0, isNewScan = true))
}
