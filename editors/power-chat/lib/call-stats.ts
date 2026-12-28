export type Sample = {
  id?: string;
  type: string;
  bytesSent?: number;
  frameWidth?: number;
  frameHeight?: number;
  audioLevel?: number;
  roundTripTime?: number;
  fractionLost?: number;
  currentRoundTripTime?: number;
  state?: string;
};

/** An idle simulcast layer can still report all the bytes sent before it paused. */
export function connection(
  sound: Sample[],
  picture: Sample[],
  previous: Sample[] = [],
) {
  const sent = (s: Sample) =>
    s.type === "outbound-rtp" &&
    (s.bytesSent ?? 0) > (previous.find((p) => p.id === s.id)?.bytesSent ?? 0);
  const level = sound.find((s) => s.type === "media-source")?.audioLevel;
  const frame = picture
    .filter(sent)
    .sort((a, b) => (b.frameWidth ?? 0) - (a.frameWidth ?? 0))[0];
  const all = [...sound, ...picture];
  const reports = all.filter((s) => s.type === "remote-inbound-rtp");
  const delay =
    reports.find((s) => s.roundTripTime !== undefined)?.roundTripTime ??
    all.find((s) => s.type === "candidate-pair" && s.state === "succeeded")
      ?.currentRoundTripTime;
  const lost = reports.flatMap((s) =>
    s.fractionLost === undefined ? [] : [s.fractionLost],
  );
  return [
    sound.some(sent)
      ? `Sending sound${level === undefined ? "" : ` at ${Math.round(level * 100)}%`}.`
      : "No sound going out.",
    frame
      ? `Sending video${frame.frameWidth ? ` at ${frame.frameWidth} × ${frame.frameHeight}` : ""}.`
      : "No picture going out.",
    delay === undefined
      ? "Round trip unknown."
      : `Round trip to the server: ${Math.round(delay * 1000)} ms.`,
    lost.length
      ? `Loss: ${Math.round(Math.max(...lost) * 1000) / 10}%.`
      : "Loss unknown.",
  ].join(" ");
}
