import { AppShell } from "@/components/app-shell";
import { UpgradeView } from "@/components/upgrade-view";

export default function UpgradesPage() {
  return (
    <AppShell active="upgrades">
      <UpgradeView />
    </AppShell>
  );
}
