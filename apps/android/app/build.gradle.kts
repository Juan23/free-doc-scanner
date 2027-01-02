plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

val uploadStore: String? = providers.gradleProperty("FDS_UPLOAD_STORE_FILE").orNull

android {
    namespace = "com.juan23.freedocscanner"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }
    ndkVersion = "27.1.12297006"
    defaultConfig {
        applicationId = "com.juan23.freedocscanner"
        minSdk = 24
        // The owner approves each move to a newer behaviour of Android.
        //noinspection OldTargetApi
        targetSdk = 36
        versionCode = 27
        versionName = "2.0.0"
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
        // Without optimization, a debug build crops a page 20 times slower.
        externalNativeBuild { cmake { arguments += "-DCMAKE_BUILD_TYPE=RelWithDebInfo" } }
    }
    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }
    signingConfigs {
        if (uploadStore != null) {
            create("release") {
                storeFile = file(uploadStore)
                storePassword = providers.gradleProperty("FDS_UPLOAD_STORE_PASSWORD").get()
                keyAlias = providers.gradleProperty("FDS_UPLOAD_KEY_ALIAS").get()
                keyPassword = providers.gradleProperty("FDS_UPLOAD_KEY_PASSWORD").get()
            }
        }
    }
    buildTypes {
        release {
            // Unsigned without the upload key, because a store build must never carry the debug key.
            signingConfig = signingConfigs.findByName("release")
            // The default rules keep the names of native methods, which jni.cpp needs.
            optimization { enable = true }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true }
    lint {
        warningsAsErrors = true
        abortOnError = true
    }
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                it.systemProperty("robolectric.graphicsMode", "NATIVE")
                // build_host_engine.sh makes this folder.
                it.systemProperty("java.library.path", providers.environmentVariable("FDS_HOST_ENGINE").getOrElse(""))
            }
        }
    }
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

dependencies {
    implementation(project(":scan"))
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.camera:camera-camera2:1.7.0")
    implementation("androidx.camera:camera-compose:1.7.0")
    implementation("androidx.camera:camera-lifecycle:1.7.0")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.core:core:1.20.0")
    implementation("androidx.exifinterface:exifinterface:1.4.2")
    implementation("androidx.lifecycle:lifecycle-livedata:2.11.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.1")
    implementation("androidx.lifecycle:lifecycle-viewmodel-navigation3:2.11.1")
    implementation("androidx.navigation3:navigation3-ui:1.2.2")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    lintChecks("com.slack.lint.compose:compose-lint-checks:1.6.1")
    testImplementation(platform("androidx.compose:compose-bom:2026.12.00"))
    testImplementation(kotlin("test-junit"))
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.11.0")
    testImplementation("org.robolectric:robolectric:4.18.1")
}
