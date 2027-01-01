plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
}

fun uploadProperty(name: String) = providers.gradleProperty("FDS_UPLOAD_$name").orNull?.ifEmpty { null }

android {
    namespace = "com.juan23.freedocscanner"
    compileSdk = 37
    ndkVersion = "27.1.12297006"

    defaultConfig {
        applicationId = "com.juan23.freedocscanner"
        minSdk = 24
        targetSdk = 36
        versionCode = 26
        versionName = "1.0.0"
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
        externalNativeBuild {
            // Google Play requires 16 KB pages, and NDK 27 aligns to them only on request.
            cmake { arguments += "-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON" }
        }
    }

    externalNativeBuild {
        cmake { path = file("src/main/cpp/CMakeLists.txt") }
    }

    signingConfigs {
        uploadProperty("STORE_FILE")?.let { store ->
            create("release") {
                storeFile = file(store)
                storePassword = uploadProperty("STORE_PASSWORD")
                keyAlias = uploadProperty("KEY_ALIAS")
                keyPassword = uploadProperty("KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    buildFeatures { compose = true }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    androidTestImplementation(libs.androidx.test.runner)
}
