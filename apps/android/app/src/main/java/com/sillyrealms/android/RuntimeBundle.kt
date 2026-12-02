package com.sillyrealms.android

import android.content.Context
import java.io.File
import java.security.DigestInputStream
import java.security.MessageDigest
import java.util.zip.ZipInputStream

internal fun unpackRuntime(context: Context): File {
    val root = File(context.noBackupFilesDir, "bundles")
    val version = context.assets.open("sr.sha256").bufferedReader().use { it.readText().trim() }
    require(version.matches(Regex("[a-f0-9]{64}")))
    val target = File(root, version)
    if (target.isDirectory) return target
    check(root.isDirectory || root.mkdirs())
    val staging = File(root, "unpacking")
    staging.deleteRecursively()
    check(staging.mkdir())
    try {
        val digest = MessageDigest.getInstance("SHA-256")
        context.assets.open("sr.zip").use { source ->
            val stream = DigestInputStream(source.buffered(), digest)
            val zip = ZipInputStream(stream)
            while (true) {
                val item = zip.nextEntry ?: break
                val file = File(staging, item.name)
                require(file.canonicalPath.startsWith(staging.canonicalPath + "/"))
                if (item.isDirectory) file.mkdirs() else {
                    file.parentFile!!.mkdirs()
                    file.outputStream().use { zip.copyTo(it) }
                }
                zip.closeEntry()
            }
            // ZipInputStream stops at the central directory; hash any remaining archive bytes.
            val scratch = ByteArray(8192)
            while (stream.read(scratch) != -1) { }
            zip.close()
        }
        check(digest.digest().joinToString("") { "%02x".format(it) } == version) { "资源包校验失败" }
        check(staging.renameTo(target)) { "无法安装运行资源" }
        root.listFiles()?.filter { it != target }?.forEach { it.deleteRecursively() }
        return target
    } catch (error: Throwable) {
        staging.deleteRecursively()
        throw error
    }
}
