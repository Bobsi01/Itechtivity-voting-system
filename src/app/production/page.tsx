import { redirect } from "next/navigation";
import { ProductionWorkspace } from "@/components/production/production-workspace";
import { StaffMasthead } from "@/components/staff/staff-masthead";
import theme from "@/components/public/public-theme.module.css";
import { publicFontVariables } from "../public-fonts";
import { getCurrentUser } from "@/lib/auth/session";

export default async function ProductionPage() {

  const user = await getCurrentUser();
  if (!user || (user.role !== "PRODUCTION" && user.role !== "ADMIN")) {
    redirect("/login?error=UNAUTHORIZED_ROLE");
  }

  return (
    <div className={`${publicFontVariables} ${theme.theme} flex flex-col`}>
      <StaffMasthead title="Card printing" />

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <ProductionWorkspace />
      </main>
    </div>
  );
}
