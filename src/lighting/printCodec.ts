// Two 161-point strokes. Each byte represents vertical displacement from
// center (128), positive down. Safe for both link previews and ActivityKit.
export const STROKE_POINTS = 161;

export function encodePrint(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodePrint(code: string | null): Uint8Array | null {
  if (!code || !/^[\w-]{430}$/.test(code)) return null;
  const raw = atob(code.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
