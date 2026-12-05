# Forecaster Pro — Supabase Security & RBAC Rules (Mandatory)
**Database status:** `forecaster_rls_hardening.sql` has already been executed on the live Supabase project and `super_admin` is active.

1. NEVER modify, regenerate, or re-run the old built-in Supabase setup SQL. Database RLS, `app_admins`, `organization_members`, and `change_requests` are already hardened.
2. NEVER use `profiles.role` or `user_metadata.role` for authorization.
   - Platform roles come ONLY from `public.app_admins` (`super_admin`, `admin`) or RPCs `is_super_admin()` / `is_app_admin()`.
   - Workspace roles come ONLY from `public.organization_members` (`owner`, `manager`, `contributor`, `viewer`) for the active `profiles.organization_id`.
3. NEVER expose `SUPABASE_SERVICE_ROLE_KEY` in client/frontend code; use the `anon` key + authenticated user session only.
4. Enforce role-based UI & write routing:
   - `owner` / `manager`: direct `insert`/`update`/`delete` on workspace tables, plus `change_requests` review/approval.
   - `contributor`: direct `insert` only (with `created_by = auth.uid()` and open checklist status); all `update`/`delete` actions MUST insert into `public.change_requests` (`status = 'pending'`).
   - `viewer` (e.g., an older child/family member): cannot write directly to workspace tables, MUST NOT see approval/admin controls, and CAN submit `create`/`update`/`delete` proposals via `public.change_requests` (`status = 'pending'`) for `owner`/`manager` approval (such as requesting a purchase or expense).
5. Use `public.add_member_by_email(p_org, p_email, p_role)` to add workspace members and `public.set_active_workspace(p_org)` to switch workspaces.
6. Preserve offline-first LocalStorage and JSON backup/restore functionality without breaking existing user data.
