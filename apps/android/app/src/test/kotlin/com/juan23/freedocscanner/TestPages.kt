package com.juan23.freedocscanner

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import java.io.File

/** Writes a drawn page with grey lines of text as a JPEG. */
internal fun drawnPage(file: File, width: Int = 600, height: Int = 800, paper: Int = 0xFFF4F1E8.toInt()): File {
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    canvas.drawColor(paper)
    val ink = Paint().apply { color = 0xFF30343C.toInt() }
    var y = height / 10f
    while (y < height * 0.9f) {
        canvas.drawRect(width * 0.1f, y, width * (if ((y / 10).toInt() % 3 == 0) 0.6f else 0.9f), y + height / 80f, ink)
        y += height / 20f
    }
    file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
    // Robolectric's decoder aborts when its first use is on a background thread.
    BitmapFactory.decodeFile(file.path)
    return file
}

internal class RecordedHaptics : HapticFeedback {
    val given = mutableListOf<HapticFeedbackType>()

    override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) {
        given += hapticFeedbackType
    }
}
