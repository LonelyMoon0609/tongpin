import { useEffect, useState } from "react";
import { lensMapUrl } from "@/lib/listen/lens";

export function LensFilter() {
  const [href, setHref] = useState("");
  useEffect(() => setHref(lensMapUrl()), []);
  if (!href) return null;
  return (
    <svg width="0" height="0" className="pointer-events-none absolute" aria-hidden>
      <filter id="lens-edge" x="-8%" y="-8%" width="116%" height="116%" colorInterpolationFilters="sRGB">
        <feImage href={href} xlinkHref={href} result="map" preserveAspectRatio="none" />
        <feDisplacementMap
          in="SourceGraphic"
          in2="map"
          scale="18"
          xChannelSelector="R"
          yChannelSelector="G"
        />
      </filter>
    </svg>
  );
}
