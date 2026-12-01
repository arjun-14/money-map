import { AppShell } from "@/components/app-shell";
import { PlaygroundView } from "@/components/playground-view";

export default function PlaygroundPage() {
  return (
    <AppShell active="playground">
      <PlaygroundView />
    </AppShell>
  );
}
