export type Role = 'admin' | 'manager' | 'engineer';

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}
