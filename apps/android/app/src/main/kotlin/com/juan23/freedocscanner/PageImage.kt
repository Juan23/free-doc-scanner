package com.juan23.freedocscanner

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntSize
import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * A page or a photo, decoded at about the size that it is shown. Give it a fixed size.
 * [version] comes from `LibraryState.pageVersions` and makes a changed file load again.
 * [onLoaded] gets the version whose picture is now on the screen.
 */
@Composable
fun PageImage(
    file: File,
    version: Int,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Fit,
    alignment: Alignment = Alignment.Center,
    onLoaded: (version: Int) -> Unit = {},
) {
    var size by remember { mutableStateOf(IntSize.Zero) }
    val currentOnLoaded by rememberUpdatedState(onLoaded)
    Box(modifier.onSizeChanged { size = it }) {
        val picture by produceState(PagePictures.cached(file, version, size), file, version, size) {
            if (size == IntSize.Zero) return@produceState
            val loaded = withContext(Dispatchers.IO) { PagePictures.load(file, version, size) } ?: return@produceState
            value = loaded
            currentOnLoaded(version)
        }
        picture?.let { Image(it, contentDescription, Modifier.fillMaxSize(), alignment, contentScale) }
    }
}

internal object PagePictures {
    private data class Key(val file: File, val version: Int, val size: IntSize)

    private val cache = object : LruCache<Key, ImageBitmap>((Runtime.getRuntime().maxMemory() / 8).toInt()) {
        override fun sizeOf(key: Key, value: ImageBitmap) = value.width * value.height * 4
    }

    /** Call it when the versions start from zero again. */
    fun forget() = cache.evictAll()

    fun cached(file: File, version: Int, size: IntSize): ImageBitmap? = cache[Key(file, version, size)]

    /** Null when the file is missing or damaged. */
    fun load(file: File, version: Int, size: IntSize): ImageBitmap? {
        cached(file, version, size)?.let { return it }
        val picture = try {
            decode(file, size)
        } catch (_: IOException) {
            null
        }
        return picture?.also { cache.put(Key(file, version, size), it) }
    }

    private fun decode(file: File, size: IntSize): ImageBitmap? {
        val header = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, header)
        if (header.outWidth <= 0) return null
        val turn = ExifInterface(file).rotationDegrees
        val shown = if (turn % 180 == 0) size else IntSize(size.height, size.width)
        val options = BitmapFactory.Options().apply {
            inSampleSize = sampleSize(IntSize(header.outWidth, header.outHeight), shown)
        }
        val picture = BitmapFactory.decodeFile(file.path, options) ?: return null
        if (turn == 0) return picture.asImageBitmap()
        val matrix = Matrix().apply { setRotate(turn.toFloat()) }
        return Bitmap.createBitmap(picture, 0, 0, picture.width, picture.height, matrix, true).asImageBitmap()
    }
}

/** The largest power of two that keeps both sides at least as sharp as they are shown, or more when Android can't draw that. */
internal fun sampleSize(picture: IntSize, shown: IntSize): Int {
    var sample = smallestDrawnDivisor(picture.width, picture.height)
    while (picture.width / (sample * 2) >= shown.width && picture.height / (sample * 2) >= shown.height) sample *= 2
    return sample
}

/** The power of two to divide both sides by. Android stops an app that draws a bitmap above 100 MB, which is 25 million pixels. */
internal fun smallestDrawnDivisor(width: Int, height: Int): Int {
    var divisor = 1
    while (width.toLong() * height / (divisor * divisor) > MAX_DRAWN_PIXELS) divisor *= 2
    return divisor
}

private const val MAX_DRAWN_PIXELS = 25_000_000L
