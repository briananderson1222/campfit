// The provider's own site icon, copied to CampFit. Decorative: the camp and
// provider names are always written next to it.
export function ProviderIcon({ src, size = 40 }: { src?: string | null; size?: number }) {
  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      style={{ width: size, height: size }}
      className="shrink-0 rounded-lg bg-white object-contain p-0.5 ring-1 ring-cream-300/80 dark:ring-pine-700/60"
    />
  );
}
