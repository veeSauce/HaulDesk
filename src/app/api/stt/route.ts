import { getPlanId, hasVoiceAddon } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BYTES = 4_000_000;

export async function GET() {
  const planId = await getPlanId();
  return Response.json({
    voiceEnabled: hasVoiceAddon(planId),
    configured: Boolean(process.env.XAI_API_KEY?.trim()),
    provider: process.env.XAI_API_KEY?.trim() ? "xai" : "browser",
  });
}

export async function POST(request: Request) {
  const planId = await getPlanId();
  if (!hasVoiceAddon(planId)) {
    return Response.json({ error: "Voice AI Add-On is required for speech-to-text." }, { status: 402 });
  }

  const key = process.env.XAI_API_KEY?.trim() ?? "";
  if (!key) {
    return Response.json({
      transcript: null,
      fallback: "browser",
      configured: false,
      note: "No xAI key configured. The browser Web Speech API is the active capture path.",
    });
  }

  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return Response.json({ error: "Audio file is required" }, { status: 400 });
    }
    if (file.size <= 0 || file.size > MAX_BYTES) {
      return Response.json({ error: "Audio clip is empty or too large" }, { status: 400 });
    }

    const upstream = new FormData();
    upstream.append("model", "grok-voice-transcribe-2.0");
    upstream.append("language", "en");
    upstream.append("format", "true");
    upstream.append("keyterm", "USDOT");
    upstream.append("keyterm", "deadhead");
    upstream.append("file", file, file.name || "speech.webm");

    const response = await fetch("https://api.x.ai/v1/stt", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: upstream,
    });
    if (!response.ok) {
      return Response.json({
        transcript: null,
        fallback: "browser",
        configured: true,
        note: `xAI speech-to-text returned HTTP ${response.status}. Falling back to browser capture.`,
      });
    }
    const data = (await response.json()) as { text?: string };
    return Response.json({
      transcript: (data.text ?? "").trim(),
      fallback: null,
      configured: true,
      provider: "xai",
    });
  } catch (error) {
    return Response.json({
      transcript: null,
      fallback: "browser",
      configured: true,
      note: error instanceof Error ? error.message : "Speech-to-text failed",
    });
  }
}
