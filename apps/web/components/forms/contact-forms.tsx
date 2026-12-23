"use client";

import { useActionState } from "react";
import { LuScanSearch, LuTrash2 } from "react-icons/lu";

import { SubmitButton } from "@/components/ui/client";
import { Label, Notice, Select } from "@/components/ui/primitives";
import {
  deleteContact,
  discoverContactsAction,
  type DiscoveryState,
} from "@/features/contacts/actions";
import { initialActionState } from "@/lib/actions";

export function DiscoverContactsForm({
  websites,
  defaultWebsiteId,
}: {
  websites: Array<{ id: string; name: string }>;
  defaultWebsiteId?: string;
}) {
  const [state, action] = useActionState<DiscoveryState, FormData>(
    discoverContactsAction,
    initialActionState,
  );
  return (
    <form action={action} className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <Label htmlFor="discover-website">Website</Label>
          <Select
            id="discover-website"
            name="websiteId"
            defaultValue={defaultWebsiteId ?? websites[0]?.id}
            className="mt-1.5"
          >
            {websites.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>
        </div>
        <SubmitButton pendingLabel="Looking…">
          <LuScanSearch aria-hidden /> Discover contacts
        </SubmitButton>
      </div>
      {state.message ? (
        <Notice tone={state.ok ? "success" : "error"} title={state.message}>
          {state.notes?.length ? (
            <ul className="list-disc space-y-1 pl-4">
              {state.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}
        </Notice>
      ) : null}
    </form>
  );
}

export function DeleteContactForm({ contactId }: { contactId: string }) {
  const [, action] = useActionState(deleteContact, initialActionState);
  return (
    <form action={action}>
      <input type="hidden" name="contactId" value={contactId} />
      <button
        type="submit"
        className="rounded p-1 text-faint hover:text-critical"
        aria-label="Remove contact"
      >
        <LuTrash2 aria-hidden className="size-4" />
      </button>
    </form>
  );
}
