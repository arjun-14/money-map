import { Suspense } from "react";

import { AppShell } from "@/components/app-shell";
import { SuccessContent } from "@/components/success-content";

export default function SuccessPage() {
  return (
    <AppShell>
      <Suspense fallback={null}>
        <SuccessContent />
      </Suspense>
    </AppShell>
  );
}
