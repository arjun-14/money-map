import type { Metadata } from "next";

import { CreateAppView } from "@/components/create-app-view";

export const metadata: Metadata = { title: "Create your own app · Money Map" };

export default function CreatePage() {
  return <CreateAppView />;
}
