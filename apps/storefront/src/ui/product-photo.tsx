"use client";

import Image from "next/image";
import { useState, type ReactNode } from "react";

export function ProductPhoto({ src, alt, sizes, priority, className, fallback }: {
  src: string;
  alt: string;
  sizes: string;
  priority?: boolean | undefined;
  className?: string;
  fallback: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return <>{fallback}</>;
  return <Image src={src} alt={alt} fill sizes={sizes} priority={priority} className={className} onError={() => setFailed(true)} />;
}
