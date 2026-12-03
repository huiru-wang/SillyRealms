import java.security.MessageDigest
import java.security.DigestInputStream
import java.io.OutputStream

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val repo = rootProject.projectDir.resolve("../..")
val content = rootProject.layout.buildDirectory.dir("content")
val assetsDir = layout.buildDirectory.dir("generated/sr-assets")
val nodeSdk = providers.environmentVariable("SR_ANDROID_NODE_HOME")
    .orElse(rootProject.layout.buildDirectory.dir("node-sdk").map { it.asFile.absolutePath })
val prepareNode by tasks.registering(Exec::class) {
    workingDir(repo)
    commandLine("node", "apps/android/scripts/prepare-node.mjs")
}
val prepareRuntime by tasks.registering(Exec::class) {
    workingDir(repo)
    commandLine("pnpm", "android:assets")
    // Source also includes the manifest-selected worlds and local workspace packages.
    // Always regenerate so a developer never ships stale Web or Server resources.
}
val packRuntime by tasks.registering(Zip::class) {
    dependsOn(prepareRuntime)
    from(content)
    destinationDirectory.set(assetsDir)
    archiveFileName.set("sr.zip")
    isPreserveFileTimestamps = false
    isReproducibleFileOrder = true
}
val identifyRuntime by tasks.registering {
    dependsOn(packRuntime)
    val archive = packRuntime.flatMap { it.archiveFile }
    val idFile = assetsDir.map { it.file("sr.sha256") }
    inputs.file(archive)
    outputs.file(idFile)
    doLast {
        val hash = MessageDigest.getInstance("SHA-256")
        archive.get().asFile.inputStream().use { input ->
            DigestInputStream(input, hash).use { it.transferTo(OutputStream.nullOutputStream()) }
        }
        idFile.get().asFile.writeText(hash.digest().joinToString("") { "%02x".format(it) })
    }
}
android {
    namespace = "com.sillyrealms.android"
    compileSdk = 36
    ndkVersion = "28.2.13676358"
    buildToolsVersion = "35.0.0"
    defaultConfig {
        applicationId = "com.sillyrealms.android"
        minSdk = 28
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = 3
        versionName = "0.1.1"
        ndk { abiFilters += "arm64-v8a" }
        externalNativeBuild { cmake { arguments += listOf("-DANDROID_STL=c++_shared", "-DSR_NODE_HOME=${nodeSdk.get()}") } }
    }
    externalNativeBuild { cmake { path = file("src/main/cpp/CMakeLists.txt"); version = "3.22.1" } }
    signingConfigs {
        providers.environmentVariable("SR_ANDROID_STORE_FILE").orNull?.let { path ->
            create("beta") {
                storeFile = file(path)
                storePassword = providers.environmentVariable("SR_ANDROID_STORE_PASSWORD").get()
                keyAlias = providers.environmentVariable("SR_ANDROID_KEY_ALIAS").get()
                keyPassword = providers.environmentVariable("SR_ANDROID_KEY_PASSWORD").get()
            }
        }
    }
    buildTypes {
        create("internal") {
            initWith(getByName("release"))
            signingConfig = signingConfigs.findByName("beta") ?: signingConfigs.getByName("debug")
            matchingFallbacks += "release"
        }
    }
    sourceSets.getByName("main").assets.srcDir(assetsDir)
    androidResources { noCompress += "zip" }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
tasks.named("preBuild") { dependsOn(identifyRuntime, prepareNode) }
tasks.matching { it.name.startsWith("configureCMake") }.configureEach { dependsOn(prepareNode) }
dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("junit:junit:4.13.2")
}
