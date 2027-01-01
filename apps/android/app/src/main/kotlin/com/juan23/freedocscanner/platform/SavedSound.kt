package com.juan23.freedocscanner.platform

import android.content.Context
import android.media.AudioManager

/** A short click, unless the phone is silent. The app's own Sound switch decides, not the phone's touch sounds setting. */
fun playSavedSound(context: Context) {
    val audio = context.getSystemService(AudioManager::class.java)
    if (audio.ringerMode == AudioManager.RINGER_MODE_NORMAL) audio.playSoundEffect(AudioManager.FX_KEY_CLICK, DEFAULT_VOLUME)
}

/** Only the call with a volume ignores the phone's touch sounds setting. */
private const val DEFAULT_VOLUME = -1f
