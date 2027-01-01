package com.juan23.freedocscanner.platform

import android.content.Context
import android.media.AudioManager

/** A short click, unless the phone is silent. */
fun playSavedSound(context: Context) {
    val audio = context.getSystemService(AudioManager::class.java)
    if (audio.ringerMode == AudioManager.RINGER_MODE_NORMAL) audio.playSoundEffect(AudioManager.FX_KEY_CLICK)
}
