import AudioToolbox
import ExpoModulesCore
import Foundation

public final class ExportSoundModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ExportSound")

    AsyncFunction("play") {
      guard let url = Bundle.main.url(forResource: "ScannerExport", withExtension: "wav") else { return }
      var sound: SystemSoundID = 0
      guard AudioServicesCreateSystemSoundID(url as CFURL, &sound) == noErr else { return }
      AudioServicesPlaySystemSoundWithCompletion(sound) { [sound] in
        AudioServicesDisposeSystemSoundID(sound)
      }
    }
  }
}
