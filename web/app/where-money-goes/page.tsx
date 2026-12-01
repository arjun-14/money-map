import { AppShell } from "@/components/app-shell";
import { FlowView } from "@/components/flow-view";

export default function WhereMoneyGoesPage() {
  return (
    <AppShell active="money-flow">
      <FlowView />
    </AppShell>
  );
}
