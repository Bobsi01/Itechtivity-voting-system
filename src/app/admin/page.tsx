import { redirect } from "next/navigation";
import { AdminWorkspace } from "@/components/admin/admin-workspace";
import theme from "@/components/public/public-theme.module.css";
import { publicFontVariables } from "../public-fonts";
import { getCurrentUser } from "@/lib/auth/session";

export default async function AdminPage() {

  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    redirect("/login?error=UNAUTHORIZED_ROLE");
  }

  return (
    <div className={`${publicFontVariables} ${theme.theme} flex min-h-dvh`}>
      <AdminWorkspace />
    </div>
  );
}
