"use client";

import { useEffect, useState } from "react";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { useRouter } from "next/navigation";
import {
  DataTable,
  PersonCell,
  Pill,
  TableSearch,
  TableToolbar,
  type ColumnDef,
} from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Building2, Plus } from "lucide-react";
import { format } from "date-fns";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { AdminUsageTable } from "@/components/usage/admin-usage-table";
import { BillingOverview, BillingPrices, STATUS_LABEL } from "@/components/admin/billing";
import { InviteLinkDialog, inviteLink } from "@/components/admin/invitations";
import { LanguageFlags } from "@/components/i18n/language-flags";
import { Textarea } from "@/components/ui/textarea";
import type { Lang } from "@/lib/i18n";

/** "Polished Nails & Co." → "polished-nails-co". */
function slugFrom(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

interface Organization {
  id: string;
  name: string;
  slug: string;
  billingStatus: string;
  enabled: boolean;
  createdAt: string;
  _count: {
    users: number;
    leads: number;
    calls: number;
    phoneNumbers: number;
    websites: number;
  };
}

export default function OrganizationsPage() {
  const { notify } = useDialogs();
  const router = useRouter();
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const blank = {
    name: "",
    slug: "",
    ownerEmail: "",
    ownerLanguage: "en" as Lang,
    ownerNote: "",
    // Not billed: a salon Kikai runs for free. Otherwise the 14-day trial.
    notBilled: false,
    // A nail salon (nail wording, the nail starter list) or any other (business-types.ts).
    trade: "general" as "nails" | "general",
  };
  const [form, setForm] = useState(blank);
  // The slug follows the name until it is typed in by hand.
  const [slugTyped, setSlugTyped] = useState(false);
  // The owner's invite link, shown once after the salon is made with one.
  const [invite, setInvite] = useState<{ link: string; email: string } | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/organizations");
      const data = await res.json();
      setOrgs(data.organizations || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function createOrg() {
    setCreating(true);
    try {
      const res = await fetch("/api/admin/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          // The diary switch is for a salon whose owner sets it up; without an
          // owner it starts off, as before, and is switched on from its page.
          billingStatus: form.notBilled ? "free" : undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        notify(err.error || "Couldn't create the organisation. Try again.");
        return;
      }
      const made = await res.json();
      setDialogOpen(false);
      setForm(blank);
      setSlugTyped(false);
      if (made.inviteEmailed) notify(`Invitation emailed to ${made.invitation.email}`, "success");
      else if (made.inviteToken) setInvite({ link: inviteLink(made.inviteToken), email: made.invitation.email });
      else if (made.inviteError) notify(`The salon is made, but the invite wasn't: ${made.inviteError}`);
      await load();
    } finally {
      setCreating(false);
    }
  }

  // Counts right-aligned and tabular, so they compare at a glance.
  const count = (id: string, header: string, get: (o: Organization) => number): ColumnDef<Organization> => ({
    id,
    header,
    accessorFn: get,
    meta: { align: "right" },
  });
  const columns: ColumnDef<Organization>[] = [
    {
      id: "name",
      header: "Organisation",
      accessorFn: (org) => `${org.name} ${org.slug}`,
      sortingFn: (a, b) => a.original.name.localeCompare(b.original.name),
      cell: ({ row: { original: org } }) => (
        <PersonCell name={org.name} detail={<code className="text-xs">{org.slug}</code>} />
      ),
    },
    {
      id: "plan",
      header: "Plan",
      accessorFn: (org) => STATUS_LABEL[org.billingStatus] ?? org.billingStatus,
    },
    count("users", "Users", (o) => o._count.users),
    count("leads", "Leads", (o) => o._count.leads),
    count("calls", "Calls", (o) => o._count.calls),
    count("sites", "Sites", (o) => o._count.websites),
    {
      // Disabled is the state a super-admin is scanning for: it stands out.
      id: "status",
      header: "Status",
      accessorFn: (org) => (org.enabled ? "Enabled" : "Disabled"),
      cell: ({ row: { original: org } }) =>
        org.enabled ? (
          <Pill className="bg-tea-green-800 text-tea-green-100">Enabled</Pill>
        ) : (
          <Pill className="bg-red-50 text-red-800">Disabled</Pill>
        ),
    },
    {
      id: "created",
      header: "Created",
      accessorFn: (org) => org.createdAt,
      meta: { className: "whitespace-nowrap text-muted-foreground" },
      cell: ({ row: { original: org } }) => format(new Date(org.createdAt), "d MMM yyyy"),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organisations"
        actions={
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="w-4 h-4 mr-1.5" />
            New organisation
          </Button>
        }
      />

      <TableToolbar>
        <TableSearch label="Search organisations" placeholder="Search organisations" value={query} onChange={setQuery} />
      </TableToolbar>

      <DataTable
        columns={columns}
        data={orgs}
        getRowId={(org) => org.id}
        onRowClick={(org) => router.push(`/admin/organizations/${org.id}`)}
        rowLabel={(org) => org.name}
        search={query}
        loading={loading}
        empty={
          <EmptyState
            icon={Building2}
            title={query ? "No organisations match that" : "No organisations yet"}
            hint={query ? undefined : "Each client gets one. Everything else in the CRM is scoped to it."}
            action={
              query ? undefined : (
                <Button size="sm" onClick={() => setDialogOpen(true)}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  New organisation
                </Button>
              )
            }
          />
        }
      />

      <BillingOverview />

      <BillingPrices />

      <AdminUsageTable names={Object.fromEntries(orgs.map((o) => [o.id, o.name]))} />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create organisation</DialogTitle>
            <DialogDescription>
              Set up a new client organisation
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium">Name</label>
              <Input
                value={form.name}
                onChange={(e) =>
                  setForm({ ...form, name: e.target.value, slug: slugTyped ? form.slug : slugFrom(e.target.value) })
                }
                placeholder="Acme Corp"
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium">Slug</label>
              <Input
                value={form.slug}
                onChange={(e) => {
                  setSlugTyped(true);
                  setForm({ ...form, slug: e.target.value.toLowerCase() });
                }}
                placeholder="acme-corp"
                className="mt-1"
              />
              <p className="text-[10px] text-muted-foreground mt-1">
                Lowercase alphanumeric with dashes
              </p>
            </div>
            <div>
              <span className="text-xs font-medium">Kind of salon</span>
              <div className="mt-1 grid grid-cols-2 gap-2">
                {(["general", "nails"] as const).map((k) => (
                  <Button
                    key={k}
                    type="button"
                    size="sm"
                    variant={form.trade === k ? "default" : "outline"}
                    aria-pressed={form.trade === k}
                    onClick={() => setForm({ ...form, trade: k })}
                  >
                    {k === "nails" ? "Nail salon" : "Any other salon or clinic"}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {form.trade === "nails"
                  ? "It starts with a nail salon's price list, without prices, to edit in Settings."
                  : "It starts with an empty price list: its own groups and treatments, added in Settings or filled from a photo."}
              </p>
            </div>
            <div>
              <label htmlFor="owner-email" className="text-xs font-medium">Owner&apos;s email (optional)</label>
              <Input
                id="owner-email"
                type="email"
                value={form.ownerEmail}
                onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })}
                placeholder="owner@salon.co.uk"
                className="mt-1"
              />
              <p className="text-[10px] text-muted-foreground mt-1">
                We email them a link (or, where email isn&apos;t set up, give you one to send). They make their
                own login, then set up their salon: its hours, services and team.
              </p>
            </div>
            {form.ownerEmail.trim() && (
              <div className="space-y-3 rounded-xl border bg-muted/40 p-3" data-testid="owner-invite-options">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium">Their language</span>
                  <LanguageFlags
                    value={form.ownerLanguage}
                    onChange={(ownerLanguage) => setForm({ ...form, ownerLanguage })}
                  />
                </div>
                <p className="-mt-2 text-[10px] text-muted-foreground">
                  The email, and setting up, start in it. They can switch with the flags at any time.
                </p>
                <div>
                  <label htmlFor="owner-note" className="text-xs font-medium">A note from you (optional)</label>
                  <Textarea
                    id="owner-note"
                    value={form.ownerNote}
                    maxLength={600}
                    rows={3}
                    onChange={(e) => setForm({ ...form, ownerNote: e.target.value })}
                    placeholder="Hi Priya, great to speak today. Here's your link to get started, any questions just call me."
                    className="mt-1"
                  />
                  <p className="text-[10px] text-muted-foreground mt-1">At the top of their email, as you write it.</p>
                </div>
              </div>
            )}
            <label className="flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                checked={form.notBilled}
                onChange={(e) => setForm({ ...form, notBilled: e.target.checked })}
                className="mt-0.5 h-4 w-4 accent-primary"
              />
              <span>
                <span className="font-medium">Not billed</span>
                <span className="block text-muted-foreground">
                  Free, with every add-on it is set up for. Leave off for the 14-day trial, which starts when the
                  owner first signs in (or now, for a salon with no owner invite).
                </span>
              </span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={createOrg}
              disabled={creating || !form.name || !form.slug}
            >
              {creating ? "Creating…" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <InviteLinkDialog link={invite?.link ?? null} email={invite?.email ?? ""} onClose={() => setInvite(null)} />
    </div>
  );
}
