package com.juan23.freedocscanner.storage

import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.TimeZone

/** A real folder in place of the app's files folder. Fixtures are the literal files that the Expo app writes. */
abstract class StorageTest {
    @get:Rule val temporary = TemporaryFolder()
    val documents: File get() = temporary.root
    private val timeZone = TimeZone.getDefault()

    @Before fun useUtc() = TimeZone.setDefault(TimeZone.getTimeZone("UTC"))

    @After fun restore() {
        TimeZone.setDefault(timeZone)
        // JUnit cannot delete a folder that a failed test leaves locked.
        documents.walkTopDown().filter { it.isDirectory }.forEach { unlock(it) }
    }

    fun put(path: String, text: String = "img-${path.substringAfterLast('/')}"): File =
        File(documents, path).apply {
            parentFile!!.mkdirs()
            writeText(text)
        }

    fun file(path: String) = File(documents, path)

    fun names(path: String): List<String> = file(path).list()!!.sorted()

    fun pageNames(scan: Scan): List<String> = scan.pages.map { it.name }

    /** Makes every rename, delete and new file in `dir` fail. */
    fun lock(dir: File) = assertTrue(dir.setWritable(false))

    fun unlock(dir: File) {
        dir.setReadable(true)
        dir.setWritable(true)
    }

    /** Makes the next rename to `path` fail, until the blocker is deleted. */
    fun block(path: String): File = file(path).apply { assertTrue(mkdirs()) }
}
