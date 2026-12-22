import { isServerComponentAuthorized } from "@/lib/auth";
import { TestToolsClient } from "@/components/TestToolsClient";

export const dynamic = "force-dynamic";

export default async function TestToolsPage() {
  const initiallyAuthorized = await isServerComponentAuthorized();
  return <TestToolsClient initiallyAuthorized={initiallyAuthorized} />;
}
