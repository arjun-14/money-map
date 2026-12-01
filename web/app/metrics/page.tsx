import { AppShell } from "@/components/app-shell";
import { MetricsView } from "@/components/metrics-view";

export default function MetricsPage() {
  return (
    <AppShell active="metrics">
      <MetricsView />
    </AppShell>
  );
}
