package com.juan23.freedocscanner.platform

import android.content.ContentProviderClient
import android.system.ErrnoException
import android.system.Os
import java.io.FileDescriptor
import java.io.FileOutputStream
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowContentProviderClient

/** The app's hold on the app that keeps the document. */
@Implements(ContentProviderClient::class)
internal class WatchedClient : ShadowContentProviderClient() {
    @Implementation
    fun close() {
        UnsyncedDisk.steps += "release"
    }
}

/** A disk that takes every write, and reports [errors] in turn only when the app asks it to finish. */
@Implements(Os::class)
internal object UnsyncedDisk {
    val errors = ArrayDeque<Int>()

    /** "sync" here, and "release" from [WatchedClient]. */
    val steps = mutableListOf<String>()

    val cuts = mutableListOf<Long>()

    fun reset() {
        errors.clear()
        cuts.clear()
        steps.clear()
    }

    @JvmStatic
    @Implementation
    fun fsync(@Suppress("UNUSED_PARAMETER") file: FileDescriptor) {
        steps += "sync"
        errors.removeFirstOrNull()?.let { throw ErrnoException("fsync", it) }
    }

    @JvmStatic
    @Implementation
    fun ftruncate(file: FileDescriptor, length: Long) {
        cuts += length
        FileOutputStream(file).channel.truncate(length)
    }
}
