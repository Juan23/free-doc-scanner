package com.juan23.freedocscanner.engine

import java.io.File
import org.junit.rules.ExternalResource

/** Stops a test with a clear message when the engine was not built for this computer. */
class HostEngine : ExternalResource() {
    override fun before() {
        val library = System.mapLibraryName("fds_jni")
        val folders = System.getProperty("java.library.path").orEmpty().split(File.pathSeparator)
        check(folders.any { File(it, library).exists() }) {
            "No $library in $folders. Run apps/android/build_host_engine.sh <folder>, " +
                "then run the tests with FDS_HOST_ENGINE=<folder>."
        }
    }
}
