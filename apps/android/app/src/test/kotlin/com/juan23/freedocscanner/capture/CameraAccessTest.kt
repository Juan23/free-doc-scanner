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
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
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
    private val asked = mutableListOf<List<Any?>>()
    private val screen = object : LifecycleOwner {
        override val lifecycle = LifecycleRegistry.createUnsafe(this)
    }

    /** What the system says to each question. It says nothing about the camera when the question closes without an answer. */
    private var answer = mapOf(Manifest.permission.CAMERA to false)
    private val user = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                asked += (input as Array<*>).toList()
                dispatchResult(requestCode, answer)
            }
        }
    }
    private var access: CameraAccess? = null

    private fun openScreen() {
        rule.runOnUiThread { screen.lifecycle.currentState = Lifecycle.State.RESUMED }
        rule.setContent {
            CompositionLocalProvider(LocalActivityResultRegistryOwner provides user, LocalLifecycleOwner provides screen) {
                access = rememberCameraAccess()
            }
        }
        rule.waitForIdle()
    }

    private fun leaveAndComeBack() {
        rule.runOnUiThread { screen.lifecycle.currentState = Lifecycle.State.STARTED }
        rule.runOnUiThread { screen.lifecycle.currentState = Lifecycle.State.RESUMED }
        rule.waitForIdle()
    }

    @Test
    fun asksWhenTheScreenOpensAndKeepsARefusal() {
        app.denyPermissions(Manifest.permission.CAMERA)

        openScreen()
        leaveAndComeBack()

        assertEquals(CameraAccess.REFUSED, access)
        assertEquals(1, asked.size)
    }

    @Test
    fun asksAgainWhenTheQuestionClosedWithoutAnAnswer() {
        app.denyPermissions(Manifest.permission.CAMERA)
        answer = emptyMap()
        openScreen()

        answer = mapOf(Manifest.permission.CAMERA to true)
        leaveAndComeBack()

        assertEquals(CameraAccess.GRANTED, access)
        assertEquals(List(2) { listOf<Any?>(Manifest.permission.CAMERA) }, asked)
    }

    @Test
    fun asksAgainAfterAPermissionForThisTimeOnly() {
        answer = mapOf(Manifest.permission.CAMERA to true)
        openScreen()
        app.denyPermissions(Manifest.permission.CAMERA)
        leaveAndComeBack()

        assertEquals(2, asked.size)
    }

    @Test
    fun aGrantedCameraNeedsNoQuestion() {
        app.grantPermissions(Manifest.permission.CAMERA)

        openScreen()

        assertEquals(CameraAccess.GRANTED, access)
        assertEquals(0, asked.size)
    }
}
