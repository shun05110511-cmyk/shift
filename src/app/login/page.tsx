import { redirect } from "next/navigation";
import { getAuthMode, getCurrentSessionUser } from "@/lib/auth/session";
import { LoginForm } from "@/components/LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = await getCurrentSessionUser();
  if (user) {
    redirect("/");
  }
  const authMode = getAuthMode();
  return <LoginForm authProvider={authMode.provider} />;
}
