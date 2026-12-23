require 'json'

Pod::Spec.new do |s|
  s.name           = 'EvoworkNative'
  s.version        = '0.1.0'
  s.summary        = 'EvoWork Mobile native module (iOS VisionKit document scanner, SFSpeechRecognizer dictation, zero-retention temp janitor)'
  s.homepage       = 'https://evowork.cn'
  s.license        = 'Proprietary'
  s.author         = 'EvoWork'
  s.platforms      = { :ios => '16.0' }
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'VisionKit', 'Speech', 'AVFoundation', 'ImageIO', 'CryptoKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
