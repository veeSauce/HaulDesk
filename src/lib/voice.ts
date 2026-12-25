export type SpeechHandle = {
  stop: () => void;
};

type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

function recognitionCtor(): (new () => RecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => RecognitionLike;
    webkitSpeechRecognition?: new () => RecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function browserSpeechAvailable(): boolean {
  return Boolean(recognitionCtor());
}

export function startBrowserSpeech(options: {
  continuous?: boolean;
  onPartial?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (message: string) => void;
  onEnd?: () => void;
}): SpeechHandle | null {
  const Ctor = recognitionCtor();
  if (!Ctor) {
    options.onError?.("This browser does not support the Web Speech API.");
    return null;
  }
  const recognition = new Ctor();
  recognition.lang = "en-US";
  recognition.continuous = Boolean(options.continuous);
  recognition.interimResults = true;
  recognition.onresult = (event) => {
    let interim = "";
    let finalText = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const piece = event.results[i][0]?.transcript ?? "";
      if (event.results[i].isFinal) finalText += piece;
      else interim += piece;
    }
    if (interim) options.onPartial?.(interim.trim());
    if (finalText.trim()) options.onFinal(finalText.trim());
  };
  recognition.onerror = (event) => {
    options.onError?.(event.error ? `Voice capture error: ${event.error}` : "Voice capture failed");
  };
  recognition.onend = () => options.onEnd?.();
  recognition.start();
  return { stop: () => recognition.stop() };
}

export async function transcribeWithBackend(blob: Blob): Promise<string | null> {
  const form = new FormData();
  form.append("file", blob, "speech.webm");
  const response = await fetch("/api/stt", { method: "POST", body: form });
  if (response.status === 402) throw new Error("Voice AI Add-On required");
  const data = (await response.json()) as { transcript?: string | null };
  return data.transcript?.trim() || null;
}

export async function recordClip(ms = 4500): Promise<Blob | null> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return null;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const recorder = new MediaRecorder(stream);
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size) chunks.push(event.data);
  };
  const done = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
  });
  recorder.start();
  await new Promise((resolve) => setTimeout(resolve, ms));
  if (recorder.state !== "inactive") recorder.stop();
  stream.getTracks().forEach((track) => track.stop());
  return done;
}
