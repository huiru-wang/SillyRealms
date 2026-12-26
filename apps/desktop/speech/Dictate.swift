import AVFoundation
import Foundation
import Speech

// One helper per utterance. stdin "stop" flushes recognition; closing the parent pipe ends capture.
final class Dictation {
    let engine = AVAudioEngine()
    let request = SFSpeechAudioBufferRecognitionRequest()
    var recognizer: SFSpeechRecognizer?
    var task: SFSpeechRecognitionTask?
    var installedTap = false
    var stopping = false

    func emit(_ payload: [String: Any]) {
        guard let json = try? JSONSerialization.data(withJSONObject: payload) else { return }
        var line = json
        line.append(10)
        FileHandle.standardOutput.write(line)
    }

    func fail(_ code: String) -> Never {
        emit(["phase": "error", "code": code])
        exit(1)
    }

    func stop() {
        if stopping { return }
        stopping = true
        if installedTap { engine.inputNode.removeTap(onBus: 0); installedTap = false }
        engine.stop()
        request.endAudio()
        if task == nil { exit(0) }
    }

    func start(language: String) {
        SFSpeechRecognizer.requestAuthorization { status in
            guard status == .authorized else { self.fail("voicePermission") }
            AVCaptureDevice.requestAccess(for: .audio) { allowed in
                DispatchQueue.main.async {
                    guard allowed else { self.fail("voicePermission") }
                    guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language)),
                          recognizer.isAvailable else { self.fail("voiceUnavailable") }
                    self.capture(recognizer)
                }
            }
        }
    }

    func capture(_ recognizer: SFSpeechRecognizer) {
        self.recognizer = recognizer
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { fail("voiceFailed") }
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { buffer, _ in
            self.request.append(buffer)
            if let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 {
                var peak: Float = 0
                for i in stride(from: 0, to: Int(buffer.frameLength), by: 16) { peak = max(peak, abs(samples[i])) }
                DispatchQueue.main.async { self.emit(["phase":"level", "level":min(1,peak * 4)]) }
            }
        }
        installedTap = true
        engine.prepare()
        do { try engine.start() } catch { fail("voiceFailed") }
        task = recognizer.recognitionTask(with: request) { result, error in
            DispatchQueue.main.async {
                if let result = result {
                    let text = result.bestTranscription.formattedString
                    self.emit(["phase":"result", "text":text, "confirmedText":result.isFinal ? text : ""])
                    if result.isFinal { exit(0) }
                }
                if error != nil { if self.stopping { exit(0) }; self.fail("voiceFailed") }
            }
        }
    }
}

let session = Dictation()
DispatchQueue.global().async {
    while let line = readLine() {
        if line == "stop" { DispatchQueue.main.async { session.stop() } }
    }
    exit(0)
}
session.start(language: CommandLine.arguments.dropFirst().first ?? "zh-CN")
dispatchMain()
