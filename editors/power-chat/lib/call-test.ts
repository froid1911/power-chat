import { playOn } from "./call-devices.js";

export function meter(stream: MediaStream, show: (level: number) => void) {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const power = samples.reduce((sum, n) => sum + n * n, 0) / samples.length;
    show(Math.min(1, Math.sqrt(power) * 5));
  }, 80);
  return () => {
    clearInterval(timer);
    void context.close();
  };
}

export async function testSound(id: string, volume: number) {
  const context = new AudioContext();
  try {
    const out = context.createMediaStreamDestination();
    const player = new Audio();
    player.srcObject = out.stream;
    await Promise.all([
      playOn(player, id, volume),
      context.resume(),
      player.play(),
    ]);
    const tone = context.createOscillator();
    const gain = context.createGain();
    const now = context.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.15, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
    tone.connect(gain).connect(out);
    tone.start();
    tone.stop(now + 1);
    await new Promise<void>((resolve) => {
      tone.onended = () => resolve();
    });
    player.pause();
  } finally {
    await context.close();
  }
}

/** The call stays silent through playback too. Closing the page cancels both. */
export function testRecording(
  stream: MediaStream | (() => Promise<MediaStream>),
  id: string,
  volume: number,
  silence: (on: boolean) => Promise<void>,
  show: (step: string, running: boolean) => void,
) {
  let closed = false;
  let recorder: MediaRecorder | undefined;
  let local: MediaStream | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let url = "";
  const player = new Audio();
  const finish = (step: string) => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    if (recorder?.state === "recording") recorder.stop();
    local?.getTracks().forEach((track) => track.stop());
    player.pause();
    if (url) URL.revokeObjectURL(url);
    void silence(false);
    show(step, false);
  };
  const failed = () => finish("Couldn't test this microphone.");
  show("Getting ready…", true);
  void silence(true)
    .then(async () => {
      if (closed) return;
      if (typeof stream === "function") {
        local = await stream();
        if (closed) {
          local.getTracks().forEach((track) => track.stop());
          return;
        }
        recorder = new MediaRecorder(local);
      } else recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onerror = failed;
      recorder.onstop = () => {
        if (closed) return;
        show("Playing back…", true);
        url = URL.createObjectURL(
          new Blob(chunks, { type: recorder?.mimeType }),
        );
        player.src = url;
        player.onended = () => finish("");
        player.onerror = failed;
        void playOn(player, id, volume)
          .then(() => {
            if (!closed) return player.play();
          })
          .catch(failed);
      };
      recorder.start();
      show("Recording for 4 seconds…", true);
      timer = setTimeout(() => {
        if (recorder?.state === "recording") recorder.stop();
      }, 4000);
    })
    .catch(failed);
  return () => finish("");
}
