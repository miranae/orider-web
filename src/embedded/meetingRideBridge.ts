export const MEETING_RIDE_CAPABILITY = "host.meetingRide.v1" as const;

/** The native host selects the meeting on the ride preparation screen. */
export function meetingRidePath(groupId: string, meetingId: string): string {
  return `/club/${encodeURIComponent(groupId)}/meetings/${encodeURIComponent(meetingId)}/ride`;
}
