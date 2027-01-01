package com.juan23.freedocscanner.capture

import android.Manifest
import android.app.Application
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.core.app.ActivityOptionsCompat
import androidx.test.core.app.ApplicationProvider
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class CameraAccessTest {
    @get:Rule val rule = createComposeRule()

    private val app = shadowOf(ApplicationProvider.getApplicationContext<Application>())
    private val asked = mutableListOf<Any?>()

    /** The user who refuses each question. */
    private val userWhoRefuses = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                asked += input
                dispatchResult(requestCode, false)
            }
        }
    }

    private fun access(): CameraAccess? {
        var access: CameraAccess? = null
        rule.setContent {
            CompositionLocalProvider(LocalActivityResultRegistryOwner provides userWhoRefuses) { access = rememberCameraAccess() }
        }
        rule.waitForIdle()
        return access
    }

    @Test
    fun asksWhenTheScreenOpensAndReportsARefusal() {
        app.denyPermissions(Manifest.permission.CAMERA)

        assertEquals(CameraAccess.REFUSED, access())
        assertEquals(listOf<Any?>(Manifest.permission.CAMERA), asked)
    }

    @Test
    fun aGrantedCameraNeedsNoQuestion() {
        app.grantPermissions(Manifest.permission.CAMERA)

        assertEquals(CameraAccess.GRANTED, access())
        assertEquals(emptyList(), asked)
    }
}
