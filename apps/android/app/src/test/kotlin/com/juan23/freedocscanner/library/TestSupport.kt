package com.juan23.freedocscanner.library

import android.graphics.Bitmap
import java.nio.ByteBuffer

/**
 * Call it before a test shows a page picture.
 * Robolectric stops the process when the thread that decodes pictures is the first to look up the buffer classes.
 */
fun loadBufferClassesOnTestThread() =
    Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).copyPixelsToBuffer(ByteBuffer.allocate(4))
