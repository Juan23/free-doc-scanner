package com.juan23.freedocscanner.scan

import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import javax.imageio.ImageIO

internal val PAGE = Quad(listOf(Point(0.0, 0.0), Point(20.0, 0.0), Point(20.0, 30.0), Point(0.0, 30.0)))

/** A black picture. */
internal fun jpegOf(width: Int, height: Int, type: Int = BufferedImage.TYPE_INT_RGB): ByteArray =
    ByteArrayOutputStream().also { ImageIO.write(BufferedImage(width, height, type), "jpg", it) }.toByteArray()

/** Files hold text in place of pictures, and each engine step adds its name to the text. */
internal class FakeEngine : ScanEngine<FakeEngine.FakePhoto> {
    /** Steps on a text in this set fail. */
    val broken = mutableSetOf<String>()
    val openPhotos = mutableListOf<FakePhoto>()
    val steps = mutableListOf<String>()
    var beforeStep: (String) -> Unit = {}

    override fun open(photo: File): FakePhoto = FakePhoto(work("open", photo.readText())).also(openPhotos::add)

    override fun clean(original: File, filter: Filter, destination: File) {
        val name = "${filter.kind.name.lowercase()}@${filter.strength}"
        destination.writeText("$name ${work(name, original.readText())}")
    }

    override fun turn(jpeg: ByteArray, clockwiseQuarterTurns: Int): ByteArray =
        "turn$clockwiseQuarterTurns ${work("turn", jpeg.decodeToString())}".toByteArray()

    override fun shrink(jpeg: ByteArray, width: Int, height: Int): ByteArray =
        jpegOf(width, height).also { steps += "shrink ${width}x$height" }

    private fun work(step: String, content: String): String {
        beforeStep("$step $content")
        steps += "$step $content"
        if (content in broken) throw IOException("Broken $content")
        return content
    }

    inner class FakePhoto(val content: String) : Photo {
        override val width = 20
        override val height = 30

        override fun findPage() = PAGE

        override fun crop(corners: Quad, destination: File) {
            check(this in openPhotos) { "$content is closed" }
            destination.writeText("crop ${work("crop", content)}")
        }

        override fun close() {
            openPhotos.remove(this)
        }
    }
}

/** Scans in folders, with the page number as the only order. */
internal class FolderScanStore(private val root: File) : ScanStore {
    override fun ids() = root.list().orEmpty().sortedDescending()

    override fun read(id: String): StoredScan? {
        val files = folder(id).listFiles() ?: return null
        val pages = files.filter { it.isFile && PAGE_FILE.matches(it.name) }.sortedBy(::number)
        return StoredScan(Scan(id, Scan.defaultName(id), pages))
    }

    override fun folder(id: String) = File(root, id)

    override fun newId() = ((root.list().orEmpty().maxOfOrNull(String::toLong) ?: 0) + 1).toString()

    override fun nextPageNumber(id: String) = (read(id)?.scan?.pages.orEmpty().maxOfOrNull(::number) ?: 0) + 1

    override fun rename(id: String, name: String) = scan(id).copy(name = name)

    override fun movePage(id: String, page: File, to: Int) =
        scan(id).let { it.copy(pages = (it.pages - page).toMutableList().apply { add(to, page) }) }

    override fun deletePage(id: String, page: File): Scan {
        if (!page.delete()) throw IOException("Could not delete ${page.name}")
        return scan(id)
    }

    override fun delete(id: String) {
        if (!folder(id).deleteRecursively()) throw IOException("Could not delete $id")
    }

    private fun scan(id: String) = read(id)?.scan ?: throw IOException("No scan $id")

    private fun number(page: File) = page.name.filter(Char::isDigit).toInt()

    private companion object {
        val PAGE_FILE = Regex("""p\d+\.jpg""")
    }
}
