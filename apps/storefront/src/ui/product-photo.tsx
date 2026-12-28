"use client";

import { cloudinaryDisplayUrl } from "@nakul/api-client";
import Image from "next/image";
import { useState, type ReactNode } from "react";

export function ProductPhoto({ src, alt, sizes, priority, className, fallback, width = 1200 }: {
  src: string;
  alt: string;
  sizes: string;
  priority?: boolean | undefined;
  className?: string;
  fallback: ReactNode;
  width?: number | undefined;
}) {
  const [failed, setFailed] = useState(false);
  const display = cloudinaryDisplayUrl(src, width);
  if (failed || !display) return <>{fallback}</>;
  return <Image src={display} alt={alt} fill sizes={sizes} priority={priority} unoptimized className={className} onError={() => setFailed(true)} />;
}
