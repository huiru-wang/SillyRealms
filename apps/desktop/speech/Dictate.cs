using System;
using System.Globalization;
using System.Linq;
using System.Speech.Recognition;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

class Dictate {
    static readonly object Output = new object();
    static void Emit(object message) {
        lock (Output) Console.WriteLine(new JavaScriptSerializer().Serialize(message));
    }

    static int Main(string[] args) {
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            var culture = CultureInfo.GetCultureInfo(args[0]);
            var installed = SpeechRecognitionEngine.InstalledRecognizers();
            var model = installed.FirstOrDefault(r => r.Culture.Equals(culture)) ??
                installed.FirstOrDefault(r => r.Culture.TwoLetterISOLanguageName == culture.TwoLetterISOLanguageName);
            if (model == null) { Emit(new { phase="error", code="voiceUnavailable" }); return 1; }
            using (var engine = new SpeechRecognitionEngine(model))
            using (var finished = new ManualResetEvent(false)) {
                engine.LoadGrammar(new DictationGrammar());
                engine.SetInputToDefaultAudioDevice();
                string committed = "";
                string separator = culture.TwoLetterISOLanguageName == "en" ? " " : "";
                engine.SpeechHypothesized += (s,e) => Emit(new { phase="result", text=committed + e.Result.Text });
                engine.SpeechRecognized += (s,e) => {
                    committed += e.Result.Text;
                    Emit(new { phase="result", text=committed, confirmedText=committed });
                    committed += separator;
                };
                engine.AudioLevelUpdated += (s,e) => Emit(new { phase="level", level=e.AudioLevel / 100.0 });
                engine.RecognizeCompleted += (s,e) => {
                    if (e.Error != null) Emit(new { phase="error", code="voiceFailed" });
                    finished.Set();
                };
                engine.RecognizeAsync(RecognizeMode.Multiple);
                var commands = new Thread(() => {
                    string line;
                    while ((line = Console.ReadLine()) != null) {
                        if (line == "stop") engine.RecognizeAsyncStop();
                    }
                    Environment.Exit(0);
                });
                commands.IsBackground = true;
                commands.Start();
                finished.WaitOne();
            }
            return 0;
        } catch (UnauthorizedAccessException) { Emit(new { phase="error", code="voicePermission" }); }
          catch (Exception) { Emit(new { phase="error", code="voiceFailed" }); }
        return 1;
    }
}
