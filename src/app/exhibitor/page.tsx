import { redirect } from "next/navigation";
import { MobileScanner } from "@/components/exhibitor/mobile-scanner";
import { BoothConfiguration } from "@/components/exhibitor/booth-configuration";
import { StaffMasthead } from "@/components/staff/staff-masthead";
import theme from "@/components/public/public-theme.module.css";
import { publicFontVariables } from "../public-fonts";
import { getCurrentUser } from "@/lib/auth/session";

interface ExhibitorPageProps {
  searchParams?: Promise<{ tab?: string }>;
}

export default async function ExhibitorPage({ searchParams }: ExhibitorPageProps) {

  const user = await getCurrentUser();
  if (!user || (user.role !== "EXHIBITOR" && user.role !== "ADMIN")) {
    redirect("/login?error=UNAUTHORIZED_ROLE");
  }

  const resolvedParams = searchParams ? await searchParams : undefined;
  const currentTab = resolvedParams?.tab === "config" ? "config" : "scanner";
  const canRecordVotes = user.role === "EXHIBITOR";

  return (
    <div className={`${publicFontVariables} ${theme.theme} flex flex-col`}>
      <StaffMasthead
        title="Booth portal"
        widthClassName="max-w-md lg:max-w-5xl"
        tabs={[
          { href: "/exhibitor?tab=scanner", label: canRecordVotes ? "Scanner and tally" : "Booth tally", isCurrent: currentTab === "scanner" },
          { href: "/exhibitor?tab=config", label: "Booth setup", isCurrent: currentTab === "config" },
        ]}
      />

      <main className="flex-1 max-w-md lg:max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-5 flex flex-col">
        {currentTab === "scanner" ? <MobileScanner canRecordVotes={canRecordVotes} /> : <BoothConfiguration />}
      </main>
    </div>
  );
}
