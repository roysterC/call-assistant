"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataTable, PersonCell, Pill, type ColumnDef } from "@/components/ui/data-table";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { KeyRound, MoreHorizontal, Plus, Trash2, UserCog, Users as UsersIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { useDialogs } from "@/components/providers/dialogs-provider";
import type { Org } from "./types";

/** The organisation's logins: add one, change its role, reset its password, remove it. Saved at once, not with the page. */
export function Logins({ org, onChanged }: { org: Org; onChanged: () => Promise<void> }) {
  const { confirm, notify } = useDialogs();
  const [userDialog, setUserDialog] = useState(false);
  const [userForm, setUserForm] = useState({
    email: "",
    name: "",
    role: "admin",
    password: "",
  });
  const [userJustCreated, setUserJustCreated] = useState<{
    email: string;
    password: string;
    /** "User created" when absent. */
    title?: string;
  } | null>(null);
  const [copiedPw, setCopiedPw] = useState(false);
  // A new password for someone who has forgotten theirs. There is no email,
  // so they ask us; we set one here and pass it on.
  const [resetFor, setResetFor] = useState<{ id: string; email: string } | null>(null);
  const [resetPassword, setResetPassword] = useState("");

  async function addUser() {
    if (!userForm.password || userForm.password.length < 8) {
      notify("Password must be at least 8 characters");
      return;
    }
    const res = await fetch(`/api/admin/organizations/${org.id}/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(userForm),
    });
    if (!res.ok) {
      const err = await res.json();
      notify(err.error || "Failed to add");
      return;
    }
    // Show the password confirmation so the admin can share it
    setUserJustCreated({
      email: userForm.email,
      password: userForm.password,
    });
    setUserForm({ email: "", name: "", role: "admin", password: "" });
    await onChanged();
  }

  function generatePassword() {
    setUserForm((f) => ({ ...f, password: randomPassword() }));
  }

  async function changeUser(userId: string, body: { role?: string; password?: string }) {
    const res = await fetch(`/api/admin/organizations/${org.id}/users/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      notify(err.error || "Failed to change that login");
      return false;
    }
    await onChanged();
    return true;
  }

  async function saveNewPassword() {
    if (!resetFor) return;
    if (resetPassword.length < 8) {
      notify("Password must be at least 8 characters");
      return;
    }
    if (!(await changeUser(resetFor.id, { password: resetPassword }))) return;
    setUserJustCreated({ email: resetFor.email, password: resetPassword, title: "Password reset" });
    setResetFor(null);
    setResetPassword("");
  }

  async function removeUser(u: { id: string; email: string }) {
    const yes = await confirm({
      title: `Remove ${u.email}?`,
      body: "They are signed out at once and can't sign in again. The salon's bookings, clients and calls are kept.",
      confirmLabel: "Remove login",
      destructive: true,
    });
    if (!yes) return;
    const res = await fetch(`/api/admin/organizations/${org.id}/users/${u.id}`, { method: "DELETE" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      notify(err.error || "Failed to remove that login");
      return;
    }
    await onChanged();
  }

  const userColumns: ColumnDef<Org["users"][number]>[] = [
    {
      id: "user",
      header: "User",
      accessorFn: (u) => `${u.name ?? ""} ${u.email}`,
      sortingFn: (a, b) => (a.original.name || a.original.email).localeCompare(b.original.name || b.original.email),
      cell: ({ row: { original: u } }) => <PersonCell name={u.name || u.email} detail={u.name ? u.email : null} />,
    },
    {
      // Whether the address is proven theirs: by an emailed invite, a reset
      // link or the confirm link. Until then it may not even be real.
      id: "email",
      header: "Email",
      accessorFn: (u) => (u.emailVerified ? "Confirmed" : "Not confirmed"),
      cell: ({ row: { original: u } }) =>
        u.emailVerified ? (
          <Pill className="bg-tea-green-900 text-tea-green-200">Confirmed</Pill>
        ) : (
          <Pill className="bg-muted text-muted-foreground">Not confirmed</Pill>
        ),
    },
    {
      id: "role",
      header: "Role",
      accessorFn: (u) => ROLE_LABEL[u.role] ?? u.role,
      cell: ({ row: { original: u } }) => <Pill className="bg-muted text-foreground">{ROLE_LABEL[u.role] ?? u.role}</Pill>,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row: { original: u } }) =>
        u.role === "superAdmin" ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`Manage ${u.email}`}
              className="ml-auto flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <MoreHorizontal className="h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {u.role !== "admin" && (
                <DropdownMenuItem onClick={() => changeUser(u.id, { role: "admin" })}>
                  <UserCog />
                  Make admin (owner)
                </DropdownMenuItem>
              )}
              {u.role !== "member" && (
                <DropdownMenuItem onClick={() => changeUser(u.id, { role: "member" })}>
                  <UserCog />
                  Make member (staff)
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => {
                  setResetPassword("");
                  setResetFor({ id: u.id, email: u.email });
                }}
              >
                <KeyRound />
                Reset password
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => removeUser(u)}>
                <Trash2 />
                Remove login
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
    },
  ];

  return (
    <>
      <section className="space-y-3" aria-labelledby="org-users">
        <div className="flex items-center justify-between">
          <h2 id="org-users" className="flex items-center gap-2 font-heading text-base font-semibold">
            <UsersIcon className="h-5 w-5" />
            Users
          </h2>
          <Button size="sm" onClick={() => setUserDialog(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Invite
          </Button>
        </div>
        <DataTable
          columns={userColumns}
          data={org.users}
          getRowId={(u) => u.id}
          empty={
            <EmptyState icon={UsersIcon} title="No users yet" hint="Nobody at this client can sign in until you add one." />
          }
        />
      </section>

      {/* Add User dialog */}
      <Dialog open={userDialog} onOpenChange={setUserDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add user</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium">Email</label>
              <Input
                type="email"
                value={userForm.email}
                onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium">Name (optional)</label>
              <Input
                value={userForm.name}
                onChange={(e) => setUserForm({ ...userForm, name: e.target.value })}
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium">Role</label>
              <Select
                items={{ admin: "Admin (owner)", member: "Member (staff)" }}
                value={userForm.role}
                onValueChange={(v) =>
                  setUserForm({ ...userForm, role: String(v) })
                }
              >
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Admin (owner)</SelectItem>
                  <SelectItem value="member">Member (staff)</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground mt-1">
                {userForm.role === "member"
                  ? "Day-to-day: diary, clients, calls, conversations and takings. Settings are read-only; no chat set-up or charges."
                  : "Everything for this salon: settings, the chat and charges."}
              </p>
            </div>
            <div>
              <label className="text-xs font-medium">
                Initial password (min 8 chars)
              </label>
              <div className="flex gap-2 mt-1">
                <Input
                  type="text"
                  value={userForm.password}
                  onChange={(e) =>
                    setUserForm({ ...userForm, password: e.target.value })
                  }
                  placeholder="Choose a password for them"
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={generatePassword}
                >
                  Generate
                </Button>
              </div>
              <p className="text-[10px] text-muted-foreground mt-1">
                You&apos;ll share this password with them directly. They can
                change it after signing in.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUserDialog(false)}>
              Cancel
            </Button>
            <Button
              onClick={addUser}
              disabled={
                !userForm.email ||
                !userForm.password ||
                userForm.password.length < 8
              }
            >
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New password for a login whose owner has forgotten it */}
      <Dialog
        open={!!resetFor}
        onOpenChange={(open) => {
          if (!open) setResetFor(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-foreground/80">
              A new password for <strong>{resetFor?.email}</strong>. Every
              device they are signed in on is signed out. Pass it on to them;
              they can change it under Settings → Account.
            </p>
            <div>
              <label htmlFor="reset-password" className="text-xs font-medium">
                New password (min 8 chars)
              </label>
              <div className="flex gap-2 mt-1">
                <Input
                  id="reset-password"
                  type="text"
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  className="flex-1 font-mono"
                />
                <Button type="button" variant="outline" size="sm" onClick={() => setResetPassword(randomPassword())}>
                  Generate
                </Button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetFor(null)}>
              Cancel
            </Button>
            <Button onClick={saveNewPassword} disabled={resetPassword.length < 8}>
              Set password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Post-creation password confirmation */}
      <Dialog
        open={!!userJustCreated}
        onOpenChange={(open) => {
          if (!open) {
            setUserJustCreated(null);
            setCopiedPw(false);
            setUserDialog(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{userJustCreated?.title ?? "User created"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-foreground/80">
              Share these credentials with{" "}
              <strong>{userJustCreated?.email}</strong>. This password won&apos;t
              be shown again.
            </p>
            <div>
              <label className="text-xs font-medium">Email</label>
              <Input
                readOnly
                value={userJustCreated?.email || ""}
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium">Password</label>
              <div className="flex gap-2 mt-1">
                <Input
                  readOnly
                  value={userJustCreated?.password || ""}
                  className="flex-1 font-mono"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard.writeText(
                      userJustCreated?.password || ""
                    );
                    setCopiedPw(true);
                    setTimeout(() => setCopiedPw(false), 2000);
                  }}
                >
                  {copiedPw ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                setUserJustCreated(null);
                setCopiedPw(false);
                setUserDialog(false);
              }}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const ROLE_LABEL: Record<string, string> = {
  superAdmin: "Super admin",
  admin: "Admin (owner)",
  member: "Member (staff)",
  stylist: "Stylist (withdrawn)",
};

/** 12 characters from letters and digits that can't be misread (no 0/O, 1/l/I). */
function randomPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => chars[n % chars.length]).join("");
}
