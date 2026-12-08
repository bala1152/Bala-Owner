export type UserRole = 'Manager' | 'Executive';

export type ApprovalStatus = 'Pending' | 'Approved' | 'Rejected' | 'Suspended';

export interface ExecutivePermissions {
  canEditCustomers: boolean;
  canEditProducts: boolean;
  canCancelBills: boolean;
}

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  requestedRole: UserRole;
  approvalStatus: ApprovalStatus;
  rejectionReason?: string;
  permissions: ExecutivePermissions;
  createdAt: string;
  approvedAt?: string;
  approvedBy?: string;
}

export type AppNotificationType =
  | 'registration_request'
  | 'account_approved'
  | 'account_rejected'
  | 'account_suspended'
  | 'account_activated'
  | 'permissions_updated'
  | 'system';

export interface AppNotification {
  id: string;
  recipientId: string;
  actorId?: string;
  title: string;
  message: string;
  notificationType: AppNotificationType;
  isRead: boolean;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export type RegistrationReviewAction =
  | 'approve'
  | 'reject'
  | 'suspend'
  | 'activate'
  | 'update_permissions';
