plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Self-signed keystore for sideloading. The file lives in android/keystore/ and
// is generated on the first CI run; the password is PULSE_KEYSTORE_PASSWORD
// (see .github/workflows/build-apk.yml) so future releases can be installed
// as updates over older ones.
val keystoreFile = rootProject.file("keystore/pulse-bot.keystore")
val keystorePassword = System.getenv("PULSE_KEYSTORE_PASSWORD") ?: "pulsebot2026"

android {
    namespace = "com.pulsebot.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.pulsebot.app"
        minSdk = 26
        targetSdk = 34
        versionCode = 3
        versionName = "1.2.0"
    }

    signingConfigs {
        if (keystoreFile.exists()) {
            create("release") {
                storeFile = keystoreFile
                storePassword = keystorePassword
                keyAlias = "pulse-bot"
                keyPassword = keystorePassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            signingConfig = if (keystoreFile.exists()) signingConfigs.getByName("release") else null
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    // WebViewAssetLoader раздаёт файлы из assets по адресу https://appassets.androidplatform.net
    implementation("androidx.webkit:webkit:1.11.0")
}
