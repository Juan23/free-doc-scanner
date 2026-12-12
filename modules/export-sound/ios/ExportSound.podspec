Pod::Spec.new do |s|
  s.name = 'ExportSound'
  s.version = '1.0.0'
  s.summary = 'Local export confirmation for Free Doc Scanner'
  s.author = 'Juan23'
  s.license = 'MIT'
  s.homepage = 'https://expo.dev'
  s.source = { :path => '.' }
  s.platform = :ios, '16.4'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.resources = 'ScannerExport.wav'
end
