package com.juan23.freedocscanner.platform

import android.app.Application
import android.media.AudioManager
import android.provider.Settings
import androidx.test.core.app.ApplicationProvider
import kotlin.test.Test
import kotlin.test.assertEquals
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowAudioManager

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], shadows = [RecordingAudio::class])
class SavedSoundTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()

    @Test
    fun `it plays when the phone's touch sounds are off, and not on a silent phone`() {
        RecordingAudio.played = 0
        Settings.System.putInt(context.contentResolver, Settings.System.SOUND_EFFECTS_ENABLED, 0)
        playSavedSound(context)
        assertEquals(1, RecordingAudio.played)

        context.getSystemService(AudioManager::class.java).ringerMode = AudioManager.RINGER_MODE_VIBRATE
        playSavedSound(context)
        assertEquals(1, RecordingAudio.played)
    }
}

/** Plays as Android does: only the call with a volume ignores the phone's touch sounds setting. */
@Implements(AudioManager::class)
class RecordingAudio : ShadowAudioManager() {
    @Implementation
    fun playSoundEffect(effect: Int) = Unit

    @Implementation
    fun playSoundEffect(effect: Int, volume: Float) {
        played++
    }

    companion object {
        var played = 0
    }
}
