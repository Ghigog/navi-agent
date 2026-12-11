/**
 * Which microphone she listens with. The Mac's own, when it has one: opening the microphone of
 * Bluetooth headphones (AirPods) switches them to their call mode, and everything they play goes
 * thin until it is closed, her voice included. With the built-in one they keep playing as they were.
 */

export interface AudioInput {
  deviceId: string;
  kind: string;
  label: string;
}

/** The built-in microphone's id, or null when there is none (or labels are not readable yet). */
export function builtInMic(devices: readonly AudioInput[]): string | null {
  const found = devices.find(
    (d) =>
      d.kind === 'audioinput' &&
      d.deviceId !== 'default' &&
      d.deviceId !== 'communications' &&
      /built-?in|macbook|imac/i.test(d.label),
  );
  return found?.deviceId ?? null;
}
