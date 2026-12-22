import { z } from "zod";

/**
 * Normalizes mobile numbers so formats like "+91 99999-99999", "09999999999",
 * and "9999999999" resolve to the same canonical value for duplicate checks.
 */
export function normalizeMobileNumber(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return digits.slice(1);
  }
  return digits;
}

export const createLeadSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters.")
    .max(100, "Customer name must be under 100 characters."),
  mobileNumber: z
    .string()
    .trim()
    .transform(normalizeMobileNumber)
    .refine(
      (v) => /^\d{10}$/.test(v),
      "Enter a valid 10-digit mobile number."
    ),
  city: z
    .string()
    .trim()
    .min(2, "City must be at least 2 characters.")
    .max(80, "City must be under 80 characters."),
  serviceId: z.coerce
    .number()
    .int("Select a valid service.")
    .min(1, "Please select a service.")
    .max(3, "Select Service 1, Service 2, or Service 3."),
  description: z
    .string()
    .trim()
    .min(10, "Please describe the requirement (at least 10 characters).")
    .max(1000, "Description must be under 1000 characters."),
});

export const subscribeSchema = z.object({
  providerId: z.coerce.number().int().min(1).max(8),
  planName: z.string().trim().min(2).max(100).optional(),
  amountInr: z.coerce.number().int().min(1).max(100000).optional(),
});

export const webhookPayloadSchema = z.object({
  eventId: z.string().trim().min(4).max(120),
  eventType: z.enum(["payment.success", "payment.failed"]),
  paymentOrderId: z.string().trim().min(4).max(120).optional(),
  paymentId: z.string().trim().min(2).max(120).optional(),
  providerId: z.coerce.number().int().min(1).max(8).optional(),
  amountInr: z.coerce.number().int().min(1).optional(),
  failureReason: z.string().trim().max(300).optional(),
  timestamp: z.string().optional(),
});

export const generateTestLeadsSchema = z.object({
  count: z.coerce.number().int().min(1).max(30).default(1),
  serviceMode: z.enum(["1", "2", "3", "mixed"]).default("mixed"),
  simulateNotificationFailure: z.boolean().default(false),
  duplicateMobileTest: z.boolean().default(false),
});

export const simulateWebhookSchema = z.object({
  mode: z.enum(["success", "failed", "duplicate", "invalid_signature"]),
  providerId: z.coerce.number().int().min(1).max(8),
  subscriptionId: z.string().uuid().optional(),
  eventId: z.string().trim().min(4).max(120).optional(),
});

export const providerUpdateSchema = z.object({
  isActive: z.boolean().optional(),
});
