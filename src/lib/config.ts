/**
 * Server-side environment configuration.
 * Never import this file from client components.
 */
function requireSecret(name: string, devFallback: string): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (process.env.NODE_ENV === "production") {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return devFallback;
}

export function getWebhookSecret(): string {
  return requireSecret("WEBHOOK_SECRET", "dev-only-webhook-secret-change-me");
}

export function getTestToolsPasscode(): string {
  return requireSecret("TEST_TOOLS_PASSCODE", "prowider-admin-2026");
}

export function getSessionSecret(): string {
  return requireSecret("SESSION_SECRET", "dev-only-session-secret-change-me");
}

export function shouldSimulateNotificationFailuresByDefault(): boolean {
  return process.env.SIMULATE_NOTIFICATION_FAILURES === "true";
}

export const SESSION_COOKIE_NAME = "prowider_test_session";
export const REQUIRED_PROVIDERS_PER_LEAD = 3;
export const DEFAULT_MONTHLY_QUOTA = 10;
export const SUBSCRIPTION_PLAN_NAME = "Monthly Pro (10 Leads)";
export const SUBSCRIPTION_AMOUNT_INR = 999;
