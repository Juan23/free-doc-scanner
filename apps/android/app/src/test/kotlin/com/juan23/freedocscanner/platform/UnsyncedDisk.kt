package com.juan23.freedocscanner.platform

import android.system.ErrnoException
import android.system.Os
import java.io.FileDescriptor
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements

/** A disk that takes every write, and reports [errors] in turn only when the app asks it to finish. */
@Implements(Os::class)
internal object UnsyncedDisk {
    val errors = ArrayDeque<Int>()

    @JvmStatic
    @Implementation
    fun fsync(@Suppress("UNUSED_PARAMETER") file: FileDescriptor) {
        errors.removeFirstOrNull()?.let { throw ErrnoException("fsync", it) }
    }
}
