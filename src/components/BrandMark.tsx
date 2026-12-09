export function BrandMark({ size = 28 }: { size?: number }) {
  return <img src="/brand-mark.svg" width={size} height={size} alt="" aria-hidden="true" style={{ flexShrink: 0 }} />;
}
