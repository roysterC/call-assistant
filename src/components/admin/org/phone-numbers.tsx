"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataTable, PersonCell, Pill, type ColumnDef } from "@/components/ui/data-table";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Phone, Plus, Trash2 } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { VOICE_CHANNEL, WHATSAPP_CHANNEL, channelLabel } from "@/lib/phone-channels";
import { useDialogs } from "@/components/providers/dialogs-provider";
import type { Org } from "./types";

/** The organisation's phone numbers: WhatsApp and the receptionist's Voice lines. Saved at once, not with the page. */
export function PhoneNumbers({ org, onChanged }: { org: Org; onChanged: () => Promise<void> }) {
  const { confirm, notify } = useDialogs();
  const [phoneDialog, setPhoneDialog] = useState(false);
  const [phoneForm, setPhoneForm] = useState({
    number: "",
    channel: WHATSAPP_CHANNEL,
    whatsappPhoneNumberId: "",
    label: "",
  });

  async function addPhone() {
    const res = await fetch(`/api/admin/organizations/${org.id}/phone-numbers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(phoneForm),
    });
    if (!res.ok) {
      const err = await res.json();
      notify(err.error || "Failed to add");
      return;
    }
    setPhoneDialog(false);
    setPhoneForm({
      number: "",
      channel: WHATSAPP_CHANNEL,
      whatsappPhoneNumberId: "",
      label: "",
    });
    await onChanged();
  }

  async function deletePhone(phoneId: string) {
    const yes = await confirm({
      title: "Remove this phone number?",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!yes) return;
    const res = await fetch(
      `/api/admin/organizations/${org.id}/phone-numbers/${phoneId}`,
      { method: "DELETE" }
    );
    if (!res.ok) notify("Couldn't remove that number. Try again.");
    await onChanged();
  }

  const phoneColumns: ColumnDef<Org["phoneNumbers"][number]>[] = [
    {
      id: "number",
      header: "Number",
      accessorKey: "number",
      cell: ({ row: { original: p } }) => <PersonCell name={p.label || p.number} detail={p.label ? p.number : null} />,
    },
    {
      id: "channel",
      header: "Channel",
      accessorFn: (p) => channelLabel(p.channel),
      cell: ({ row: { original: p } }) => (
        <Pill className="bg-muted capitalize text-foreground">{channelLabel(p.channel)}</Pill>
      ),
    },
    {
      id: "provider",
      header: "Provider ID",
      accessorFn: (p) => p.whatsappPhoneNumberId || "",
      meta: { className: "font-mono text-xs text-muted-foreground" },
      cell: ({ row: { original: p } }) => p.whatsappPhoneNumberId || "—",
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row: { original: p } }) => (
        <Button variant="ghost" size="sm" onClick={() => deletePhone(p.id)} aria-label={`Remove ${p.number}`}>
          <Trash2 className="h-4 w-4" />
        </Button>
      ),
    },
  ];

  return (
    <>
      <section className="space-y-3" aria-labelledby="org-phones">
        <div className="flex items-center justify-between">
          <h2 id="org-phones" className="flex items-center gap-2 font-heading text-base font-semibold">
            <Phone className="h-5 w-5" />
            Phone numbers
          </h2>
          <Button size="sm" onClick={() => setPhoneDialog(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Add
          </Button>
        </div>
        <DataTable
          columns={phoneColumns}
          data={org.phoneNumbers}
          getRowId={(p) => p.id}
          empty={
            <EmptyState
              icon={Phone}
              title="No phone numbers registered"
              hint="Add the WhatsApp or voice number this client answers on."
            />
          }
        />
      </section>

      {/* Add Phone dialog */}
      <Dialog open={phoneDialog} onOpenChange={setPhoneDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add phone number</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium">Phone number (E.164)</label>
              <Input
                value={phoneForm.number}
                onChange={(e) => setPhoneForm({ ...phoneForm, number: e.target.value })}
                placeholder="+441234567890"
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium">Channel</label>
              <Select
                items={{ [WHATSAPP_CHANNEL]: "WhatsApp", [VOICE_CHANNEL]: "Voice (our receptionist)" }}
                value={phoneForm.channel}
                onValueChange={(v) =>
                  setPhoneForm({ ...phoneForm, channel: String(v) })
                }
              >
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={WHATSAPP_CHANNEL}>WhatsApp</SelectItem>
                  <SelectItem value={VOICE_CHANNEL}>Voice (our receptionist)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {phoneForm.channel === WHATSAPP_CHANNEL ? (
              <div>
                <label className="text-xs font-medium">
                  WhatsApp Phone Number ID (from Meta)
                </label>
                <Input
                  value={phoneForm.whatsappPhoneNumberId}
                  onChange={(e) =>
                    setPhoneForm({
                      ...phoneForm,
                      whatsappPhoneNumberId: e.target.value,
                    })
                  }
                  placeholder="1087732817755104"
                  className="mt-1"
                />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Calls to this number are answered by our receptionist once its
                webhook in Twilio points at /api/twilio/voice.
              </p>
            )}
            <div>
              <label className="text-xs font-medium">Label (optional)</label>
              <Input
                value={phoneForm.label}
                onChange={(e) => setPhoneForm({ ...phoneForm, label: e.target.value })}
                placeholder="Main line"
                className="mt-1"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPhoneDialog(false)}>
              Cancel
            </Button>
            <Button onClick={addPhone} disabled={!phoneForm.number}>
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
