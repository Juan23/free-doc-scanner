package com.juan23.freedocscanner.platform

import android.os.ParcelFileDescriptor
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileDescriptor

/**
 * Returns once the bytes are on the disk. Shared folders accept every write, and report a full phone only then.
 * [isEmptiedOnFailure] is only for a file that held nothing before.
 */
internal fun File.copyToShared(destination: ParcelFileDescriptor, isEmptiedOnFailure: Boolean = false) =
    ParcelFileDescriptor.AutoCloseOutputStream(destination).use { out ->
        try {
            inputStream().use { it.copyTo(out) }
            syncIfOnDisk(out.fd)
        } catch (error: Exception) {
            // Android's Downloads app needs space when the file closes. On a full phone it stops, and then deletes nothing.
            if (isEmptiedOnFailure) empty(out.fd, error)
            throw error
        }
    }

private fun empty(file: FileDescriptor, error: Exception) {
    try {
        Os.ftruncate(file, 0)
    } catch (notEmptied: ErrnoException) {
        error.addSuppressed(notEmptied)
    }
}

private fun syncIfOnDisk(file: FileDescriptor) {
    try {
        Os.fsync(file)
    } catch (error: ErrnoException) {
        // A cloud app can give a pipe, which has no disk to wait for.
        if (error.errno != OsConstants.EINVAL) throw error
    }
}
