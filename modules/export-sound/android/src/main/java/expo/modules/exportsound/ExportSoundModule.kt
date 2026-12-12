package expo.modules.exportsound

import android.media.AudioManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ExportSoundModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ExportSound")

    AsyncFunction<Unit>("play") {
      val audio = appContext.reactContext?.getSystemService(AudioManager::class.java)
      if (audio?.ringerMode == AudioManager.RINGER_MODE_NORMAL) {
        audio.playSoundEffect(AudioManager.FX_KEY_CLICK)
      }
    }
  }
}
