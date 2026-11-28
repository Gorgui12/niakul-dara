"use client";

import { useEffect } from "react";
import { track, type AnalyticsEvent } from "@/lib/analytics";

/** Émet un événement de navigation au montage (aucun effet sans consentement ni identifiant de mesure). */
export function TrackOnMount({ event, params }: { event: AnalyticsEvent; params?: Record<string, unknown> }) {
  const key = JSON.stringify(params ?? {});
  useEffect(() => { track(event, JSON.parse(key) as Record<string, unknown>); }, [event, key]);
  return null;
}
