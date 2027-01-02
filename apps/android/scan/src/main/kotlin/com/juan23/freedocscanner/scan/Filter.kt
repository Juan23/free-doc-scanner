package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException
import kotlin.math.abs
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString

@Serializable
enum class FilterKind {
    @SerialName("original") ORIGINAL,
    @SerialName("clean") CLEAN,
    @SerialName("gray") GRAYSCALE,
}

/** [strength] runs from 0 (Light) through 1 (Normal) to 2 (Strong). */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class Filter(
    val kind: FilterKind,
    // Older versions of the app refuse a record without it.
    @EncodeDefault val strength: Double = NORMAL_STRENGTH,
) {
    init {
        require(strength in LIGHT_STRENGTH..STRONG_STRENGTH) { "No strength $strength" }
    }

    companion object {
        const val LIGHT_STRENGTH = 0.0
        const val NORMAL_STRENGTH = 1.0
        const val STRONG_STRENGTH = 2.0
        private const val SNAP_DISTANCE = 0.1

        /** Makes Normal easy to hit with a finger. */
        fun snapToNormal(strength: Double): Double =
            if (abs(strength - NORMAL_STRENGTH) < SNAP_DISTANCE) NORMAL_STRENGTH else strength
    }
}

/** Null when the file is missing or holds no valid filter. */
internal fun readFilter(file: File): Filter? =
    try {
        if (file.exists()) savedJson.decodeFromString<Filter>(file.readText()) else null
    } catch (_: IOException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }

internal fun encodeFilter(filter: Filter): String = savedJson.encodeToString(filter)

internal fun writeFilter(file: File, filter: Filter) = file.publishText(encodeFilter(filter))

/** The filter for new scans. [folder] is the app's files folder. */
class DefaultFilter(folder: File) {
    private val file = File(folder, "filter")
    private val cleanUpOff = File(folder, "clean-up-off")

    /** An old version stored "no clean-up" as an empty file. */
    fun read(): Filter =
        readFilter(file) ?: Filter(if (cleanUpOff.exists()) FilterKind.ORIGINAL else FilterKind.CLEAN)

    fun save(filter: Filter) = writeFilter(file, filter)
}
