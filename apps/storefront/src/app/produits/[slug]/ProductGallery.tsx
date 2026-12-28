"use client";

import { useState } from "react";
import type { ProductImage } from "@nakul/api-client";
import { cx, ProductVisual } from "@/ui";

export function ProductGallery({ images, title, icon }: { images: ProductImage[]; title: string; icon?: string | undefined }) {
  const [active, setActive] = useState(0);
  const current = images[active] ?? images[0];
  return (
    <div className="space-y-3">
      <ProductVisual title={title} icon={icon} imageUrl={current?.url ?? null} alt={current?.alt} ratio="4/3" priority width={1200} sizes="(max-width: 1024px) 100vw, 55vw" className="!aspect-[16/10] !rounded-panel sm:!aspect-[4/3]" />
      {images.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Photos du produit">
          {images.map((img, i) => (
            <button
              key={img.url}
              type="button"
              onClick={() => setActive(i)}
              aria-pressed={i === active}
              aria-label={`Voir la photo ${i + 1} sur ${images.length}`}
              className={cx("relative h-16 w-20 overflow-hidden rounded-ctl border-2 bg-ocean-50 focus:outline-none focus:ring-2 focus:ring-ocean-300", i === active ? "border-ocean-600" : "border-transparent")}
            >
              <ProductVisual title={title} icon={icon} imageUrl={img.url} alt="" ratio="4/3" width={160} sizes="80px" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
