type Option = { value: string; label: string };

/** Keep catalog order and return source indices so filtering never changes an option's identity. */
export function matchingOptionIndices(options: readonly Option[], query: string): number[] {
  const needle = query.trim().toLowerCase();
  const matches: number[] = [];
  options.forEach(({ value, label }, index) => {
    if (!needle || (value !== '' && (label.toLowerCase().includes(needle) || value.toLowerCase().includes(needle)))) {
      matches.push(index);
    }
  });
  return matches;
}
