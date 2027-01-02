import AudioToolbox
import Foundation

/// The click after a save. It follows the silent switch.
func playSaveClick() {
  guard let file = Bundle.main.url(forResource: "ScannerExport", withExtension: "wav") else { return }
  var sound: SystemSoundID = 0
  guard AudioServicesCreateSystemSoundID(file as CFURL, &sound) == noErr else { return }
  AudioServicesPlaySystemSoundWithCompletion(sound) { [sound] in AudioServicesDisposeSystemSoundID(sound) }
}
