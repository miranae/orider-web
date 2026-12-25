/** 옵저버 관전 모듈의 공개 입구. three 는 `loadObserverScene` 을 부를 때만 불러온다. */
import type { MountObserverScene } from "./types";

export type * from "./types";
export { ObserverSceneError, type ObserverLostReason, type ObserverSceneErrorCode } from "./errors";
export { createWorldEventFeed, type WorldEventFeed, type WorldEventFeedOptions, type WorldEventResult } from "./world-event";
export {
  courseLine, createPlayback, jerseyCss, jerseyFor, laneFor, posesFrom, TIMING,
  type Jersey, type Playback, type PlaybackInput, type PlaybackOptions, type PlaybackRider, type SampleSource,
} from "./playback";
export { direct, directorRiders, type DirectorRider, type Shot } from "./director";
export { createNoticeTracker, type NoticeRider, type RaceNotice } from "./notices";
export {
  createLabelPlacer, placeLabels,
  type Box, type LabelPlacer, type LabelRequest, type PlacedLabel, type PlaceArea, type Placement, type Spot,
} from "./labels";
export {
  cacheStorageCache, loadObserverPacks, pendingPackBytes, planObserverPacks, resetObserverPacks,
  type ObserverPackEnv, type ObserverPackRequest, type ObserverPlan, type PackCache, type PlannedFile,
} from "./packs";

export const loadObserverScene = (): Promise<MountObserverScene> => import("./scene/index").then(module => module.mountObserverScene);
