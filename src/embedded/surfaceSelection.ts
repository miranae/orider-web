import type { HostBridgeEnvelope } from "./bridge";

export const RETAINED_SURFACE_SELECTION_CAPABILITY = "host.surfaceSelected" as const;
export const SURFACE_SELECTION_REQUEST_ID_CAPABILITY = "surface-selection-request-id-v1" as const;

export const HUB_SURFACE_SELECTION_CAPABILITY = "hub-surface-selection-v1";

export type HubSelectionSurface = "clubs" | "explore";
export type TrainingSurfaceKind = "fitness" | "plan";

export interface SurfaceSelection {
  surface: TrainingSurfaceKind | HubSelectionSurface | null;
  requestId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseSurfaceSelectionMessage(
  message: HostBridgeEnvelope,
): SurfaceSelection | null {
  if (message.type !== "host.surfaceSelected") return null;
  if (
    message.requestId !== undefined
    && (message.requestId.trim().length === 0 || message.requestId.length > 128)
  ) return null;
  if (!isRecord(message.payload)) return null;
  const keys = Object.keys(message.payload);
  if (keys.length !== 1 || keys[0] !== "surface") return null;
  const surface = message.payload.surface;
  if (surface !== "fitness" && surface !== "plan" && surface !== "clubs" && surface !== "explore" && surface !== null) return null;
  return { surface, requestId: message.requestId };
}
