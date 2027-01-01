package com.juan23.freedocscanner.scan

import java.io.File
import java.io.IOException
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encodeToString

/**
 * Each scan is a folder in [root] with the files of [PageFiles], `name.json` and the page order `pages-<revision>.json`.
 * The Expo versions of the app wrote the same files, so their names and contents must not change.
 */
class SavedScanStore(private val root: File, private val now: () -> Long = System::currentTimeMillis) : ScanStore {
    override fun ids(): List<String> {
        if (!root.exists()) return emptyList()
        return root.entries().filter { it.isDirectory && SCAN_ID.matches(it.name) }.map(File::getName)
            .sortedByDescending(String::toLong)
    }

    override fun read(id: String): StoredScan? {
        val folder = folder(id)
        if (!folder.isDirectory) return null
        val contents = ScanFolder.read(folder)
        return StoredScan(scan(id, contents.numbers), hasHiddenPages = contents.unfinishedRotations.isNotEmpty())
    }

    override fun folder(id: String) = File(root, id)

    override fun newId(): String {
        root.createFolder()
        return generateSequence(now()) { it + 1 }.map(Long::toString).first { !folder(it).exists() }
    }

    override fun nextPageNumber(id: String): Int {
        val contents = ScanFolder.read(folder(id))
        return (contents.numbers + contents.removed + contents.unfinishedRotations).maxOrNull().let { (it ?: 0) + 1 }
    }

    override fun rename(id: String, name: String): Scan {
        val kept = name.trim().take(Scan.MAX_NAME_LENGTH)
        val whole = if (kept.lastOrNull()?.isHighSurrogate() == true) kept.dropLast(1) else kept
        File(folder(id), NAME).publishText(savedJson.encodeToString(whole.trimEnd()))
        return read(id)?.scan ?: throw IOException("No scan $id")
    }

    override fun movePage(id: String, page: File, to: Int): Scan = edit(id, page) { contents, number ->
        val others = contents.numbers - number
        val at = to.coerceIn(0, others.size)
        PageOrder(others.take(at) + number + others.drop(at), contents.removed.toList())
    }

    override fun deletePage(id: String, page: File): Scan = edit(id, page) { contents, number ->
        PageOrder(contents.numbers - number, contents.removed.toList() + number)
    }

    override fun delete(id: String) {
        if (!folder(id).deleteRecursively()) throw IOException("Could not delete scan $id")
    }

    private fun edit(id: String, page: File, change: (ScanFolder, Int) -> PageOrder): Scan {
        val folder = folder(id)
        val contents = ScanFolder.read(folder)
        if (contents.unfinishedRotations.isNotEmpty()) throw IOException("A rotation in scan $id is not finished")
        val number = contents.numbers.firstOrNull { pageFile(folder, it) == page } ?: throw IOException("${page.name} is gone")
        val order = change(contents, number)
        contents.publish(order)
        return scan(id, order.order)
    }

    private fun scan(id: String, numbers: List<Int>) =
        Scan(id, readName(folder(id)) ?: Scan.defaultName(id), numbers.map { pageFile(folder(id), it) })

    private fun readName(folder: File): String? {
        // A rename that the Expo app did not finish leaves only the previous name.
        val file = listOf(NAME, "name.previous.json").map { File(folder, it) }.firstOrNull(File::exists) ?: return null
        return try {
            savedJson.decodeFromString<String>(file.readText()).takeIf(String::isNotBlank)
        } catch (_: SerializationException) {
            null
        } catch (_: IOException) {
            null
        }
    }

    private companion object {
        const val NAME = "name.json"

        // Longer numbers do not fit in a Long.
        val SCAN_ID = Regex("""\d{1,18}""")
    }
}

@Serializable
private data class PageOrder(val order: List<Int>, val removed: List<Int>)

private class ScanFolder(
    private val folder: File,
    /** Page numbers in the order of the scan. */
    val numbers: List<Int>,
    val removed: Set<Int>,
    val unfinishedRotations: Set<Int>,
    private val revisions: List<Pair<Int, File>>,
) {
    /** The new order is on the disk before any file that the old one needs goes away. */
    fun publish(order: PageOrder) {
        val revision = (revisions.firstOrNull()?.first ?: 0) + 1
        File(folder, "pages-$revision.json").publishText(savedJson.encodeToString(order))
        revisions.forEach { (_, file) -> file.delete() }
        deleteRemoved(folder.entries(), order.removed.toSet())
    }

    companion object {
        private val PAGE = Regex("""p(\d+)\.jpg""")
        private val PAGE_PART = Regex("""[po](\d+)\.jpg\.part""")
        private val REPLACEMENT = Regex("""([po](\d+)\.jpg)\.tmp""")
        private val ROTATION = Regex("""(p(\d+)\.jpg)\.rotate""")
        private val ANY_PAGE_FILE = Regex("""[po](\d+)\.jpg(?:\.(?:tmp|part|rotate))?|f(\d+)\.json(?:\.part)?""")
        private val ORDER = Regex("""pages-(\d+)\.json""")

        /** Finishes what a stopped app left behind, and hides the pages that it cannot finish. */
        fun read(folder: File): ScanFolder {
            val found = folder.entries()
            val revisions = found.mapNotNull { file ->
                ORDER.matchEntire(file.name)?.let { it.groupValues[1].toInt() to file }
            }.sortedByDescending { it.first }
            val saved = revisions.firstNotNullOfOrNull { (_, file) -> readOrder(file) } ?: PageOrder(emptyList(), emptyList())
            val removed = saved.removed.toSet()
            deleteRemoved(found, removed)
            val unfinishedRotations = finishRotations(folder, found, removed)
            val hidden = removed + unfinishedRotations
            finishReplacements(folder, hidden)
            val places = saved.order.withIndex().associate { (place, number) -> number to place }
            val numbers = folder.entries().mapNotNull { PAGE.matchEntire(it.name)?.groupValues?.get(1)?.toInt() }
                .filter { it !in hidden }
                .sortedWith(compareBy<Int> { places[it] ?: places.size }.thenBy { it })
            return ScanFolder(folder, numbers, removed, unfinishedRotations, revisions)
        }

        /** Null when the file was cut off. */
        private fun readOrder(file: File): PageOrder? {
            val text = file.readText()
            return try {
                savedJson.decodeFromString<PageOrder>(text)
            } catch (_: SerializationException) {
                null
            }
        }

        private fun deleteRemoved(files: List<File>, removed: Set<Int>) = files.forEach { file ->
            val match = ANY_PAGE_FILE.matchEntire(file.name) ?: return@forEach
            if (match.groupValues.drop(1).first(String::isNotEmpty).toInt() in removed) file.delete()
        }

        private fun finishRotations(folder: File, files: List<File>, removed: Set<Int>): Set<Int> =
            files.mapNotNull { file ->
                val (page, number) = ROTATION.matchEntire(file.name)?.destructured ?: return@mapNotNull null
                if (number.toInt() in removed) return@mapNotNull null
                try {
                    PageFiles.finishRotation(File(folder, page))
                    null
                } catch (_: IOException) {
                    number.toInt()
                }
            }.toSet()

        private fun finishReplacements(folder: File, hidden: Set<Int>) = folder.entries().forEach { file ->
            PAGE_PART.matchEntire(file.name)?.let { part ->
                if (part.groupValues[1].toInt() !in hidden) file.delete()
            }
            REPLACEMENT.matchEntire(file.name)?.let { replacement ->
                val (target, number) = replacement.destructured
                if (number.toInt() in hidden) return@let
                // The Expo app deleted the old file only after the new one was complete.
                if (File(folder, target).exists()) file.delete() else file.renameTo(File(folder, target))
            }
        }
    }
}

private fun pageFile(folder: File, number: Int) = File(folder, "p$number.jpg")

private fun File.entries(): List<File> = listFiles()?.toList() ?: throw IOException("Could not read the folder $name")
