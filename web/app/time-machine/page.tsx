import { AppShell } from "@/components/app-shell";
import { TimeMachineView } from "@/components/time-machine-view";

export default function TimeMachinePage() {
  return (
    <AppShell active="time-machine">
      <TimeMachineView />
    </AppShell>
  );
}
