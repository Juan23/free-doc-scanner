package com.juan23.freedocscanner.engine

import java.io.File
import org.junit.rules.ExternalResource

/** Stops a test with a clear message when the engine was not built for this computer. */
class HostEngine : ExternalResource() {
    override fun before() {
        val folder = System.getProperty("java.library.path").orEmpty()
        val library = File(folder, System.mapLibraryName("fds_jni"))
        check(library.exists()) {
            "No native engine at $library. Run apps/android/build_host_engine.sh <folder>, " +
                "then run the tests with FDS_HOST_ENGINE=<folder>."
        }
    }
}
