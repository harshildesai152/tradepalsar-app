import { Suspense } from "react";
import DeskPage from "@/components/desk/DeskPage";

export const metadata = { title: "Client app" };

export default function Page() {
  return <Suspense><DeskPage app="client" /></Suspense>;
}
