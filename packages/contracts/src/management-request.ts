/** Initial vocabulary for the first service-management flow. */
export type ManagementRequestStatus =
  | "prepared"
  | "submitted"
  | "confirmed";

/** A request visible in the authenticated user's management history. */
export interface ManagementRequestSummary {
  id: string;
  serviceId: string;
  status: ManagementRequestStatus;
  createdAt: string;
  updatedAt: string;
}
