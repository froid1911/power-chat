/** A single tap on the outgoing track feeds both the watch and all visible buttons. */
export function callMeter() {
  let track: MediaStreamTrack | undefined;
  let context: AudioContext | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let peak: number | undefined;
  const draw = (level: number) => {
    const display =
      globalThis.document?.querySelector?.<HTMLMeterElement>(
        "[data-call-level]",
      );
    if (display) display.value = Math.min(1, level * 5);
    const ring = level
      ? `0 0 0 ${Math.min(3, Math.sqrt(level) * 7)}px #3dd6c4`
      : "";
    globalThis.document
      ?.querySelectorAll?.<HTMLElement>("[data-call-mic]")
      .forEach((el) => {
        el.style.boxShadow = ring;
      });
  };
  const follow = (next?: MediaStreamTrack) => {
    if (track === next) return;
    clearInterval(timer);
    void context?.close().catch(() => undefined);
    context = undefined;
    track = next;
    peak = undefined;
    draw(0);
    if (!next || !globalThis.AudioContext) return;
    try {
      const ctx = new AudioContext();
      context = ctx;
      if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      ctx.createMediaStreamSource(new MediaStream([next])).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      timer = setInterval(() => {
        if (ctx.state !== "running") return draw(0);
        analyser.getFloatTimeDomainData(samples);
        let level = 0;
        for (const sample of samples) level += sample * sample;
        level = Math.sqrt(level / samples.length);
        peak = Math.max(peak ?? 0, level);
        draw(level);
      }, 100);
    } catch {
      follow();
    }
  };
  return {
    follow,
    resume: () => void context?.resume().catch(() => undefined),
    read() {
      const value = peak;
      peak = undefined;
      return value;
    },
  };
}
