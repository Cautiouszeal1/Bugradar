// Rules for anything that leaves BugRadar towards a third party. The MVP has
// no email provider, so sending is always refused; approval rules still apply
// to drafts the person sends from their own mail client.

import type { Category, DeliveryStatus } from "../types/domain";

export const SECURITY_SENSITIVE_CATEGORIES: readonly Category[] = ["security", "repository"];

export interface OutboundContact {
  intendedForSecurity: boolean;
  valueKind: "email" | "url" | "phone";
}

export type OutboundDecision =
  | { allowed: true }
  | {
      allowed: false;
      code:
        | "EMAIL_NOT_CONFIGURED"
        | "NOT_APPROVED"
        | "NO_CONTACT"
        | "CONTACT_NOT_FOR_SECURITY"
        | "EMPTY_DRAFT";
      message: string;
    };

export function canApproveDisclosure(input: {
  contact: OutboundContact | null;
  findingCategories: readonly Category[];
  body: string;
}): OutboundDecision {
  if (!input.contact) {
    return { allowed: false, code: "NO_CONTACT", message: "Choose who this draft is for first." };
  }
  if (!input.body.trim()) {
    return { allowed: false, code: "EMPTY_DRAFT", message: "The draft is empty." };
  }
  const hasSecurityContent = input.findingCategories.some((c) =>
    SECURITY_SENSITIVE_CATEGORIES.includes(c),
  );
  if (hasSecurityContent && !input.contact.intendedForSecurity) {
    return {
      allowed: false,
      code: "CONTACT_NOT_FOR_SECURITY",
      message:
        "This draft contains security findings. Send it only to a contact published for security reports, such as the Contact in security.txt.",
    };
  }
  return { allowed: true };
}

/**
 * Whether BugRadar itself may email a disclosure. No provider is implemented
 * in the MVP, so this always refuses; it exists so that adding a provider later
 * cannot skip the approval checks.
 */
export function canSendDisclosureEmail(input: {
  providerConfigured: boolean;
  deliveryStatus: DeliveryStatus;
  contact: OutboundContact | null;
  findingCategories: readonly Category[];
}): OutboundDecision {
  if (!input.providerConfigured) {
    return {
      allowed: false,
      code: "EMAIL_NOT_CONFIGURED",
      message:
        "Email sending isn't set up. Copy the approved draft or open it in your own email app.",
    };
  }
  if (input.deliveryStatus !== "approved") {
    return {
      allowed: false,
      code: "NOT_APPROVED",
      message: "Approve the draft before sending it.",
    };
  }
  if (!input.contact || input.contact.valueKind !== "email") {
    return { allowed: false, code: "NO_CONTACT", message: "This contact has no email address." };
  }
  const hasSecurityContent = input.findingCategories.some((c) =>
    SECURITY_SENSITIVE_CATEGORIES.includes(c),
  );
  if (hasSecurityContent && !input.contact.intendedForSecurity) {
    return {
      allowed: false,
      code: "CONTACT_NOT_FOR_SECURITY",
      message: "Security findings can only go to a security contact.",
    };
  }
  return { allowed: true };
}

/** The MVP ships without an email provider. */
export const EMAIL_PROVIDER_CONFIGURED = false;
