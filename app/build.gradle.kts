plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.example.netshield"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.example.netshield"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        debug {
            // ⚠️ REPLACE 192.168.1.7 WITH YOUR PC'S OWN LAN IP ⚠️
            // This must be the IPv4 address of the computer running XAMPP
            // (Apache), on the SAME Wi-Fi network as your phone/emulator —
            // NOT a random/placeholder IP. Find yours with:
            //   Windows:      ipconfig            → "IPv4 Address"
            //   macOS/Linux:  ifconfig | grep inet
            // If you're using the Android *emulator* (not a real phone),
            // leave this as-is — 10.0.2.2 (an emulator-only alias already
            // tried automatically by ApiClient) will reach your host PC.
            // MainActivity also auto-discovers a handful of nearby hosts on
            // your subnet as a fallback, but setting the real IP here is
            // faster and more reliable than relying on that.
            buildConfigField("String", "API_BASE_URL", "\"http://192.168.1.6/NetShield/backend\"")
            buildConfigField("String", "API_KEY", "\"${System.getenv("NETSHIELD_API_KEY") ?: ""}\"")

        }
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            buildConfigField("String", "API_BASE_URL", "\"https://api.netshield.sec/NetShield/backend\"")
            buildConfigField("String", "API_KEY", "\"${System.getenv("NETSHIELD_API_KEY") ?: ""}\"")

        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
    kotlinOptions {
        jvmTarget = "11"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.biometric)
    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    debugImplementation(libs.androidx.compose.ui.tooling)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}