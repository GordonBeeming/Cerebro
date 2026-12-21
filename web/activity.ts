type Report = { second: number; tokens: number };

// Negative age is a packet approaching the surface on the buffered timeline.
// A report triggers one cortical response, never a repeating pulse.
export function impulses(rows: Report[], playhead: number) {
  return rows.flatMap(({ second, tokens }) => {
    const age = playhead - second;
    if (tokens <= 0 || age < -3 || age >= 6) return [];
    const strength = Math.sqrt(tokens / (tokens + 500));
    const envelope = Math.min(1, (age + 3) * 1.5, 1 - age / 6);
    return [{ age, strength, power: strength * envelope }];
  });
}
