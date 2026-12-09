/** Avatar letters: "Ravi Kumar" → "RK"; one word → its first two letters; nothing → "?". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1] ?? '') : '';
  const letters = last === '' ? first.slice(0, 2) : `${first.charAt(0)}${last.charAt(0)}`;
  return letters.toUpperCase() || '?';
}
