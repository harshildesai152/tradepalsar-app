import { Suspense } from "react";
import DeskPage from "@/components/desk/DeskPage";

export const metadata = { title: "AP verification" };

export default function Page() {
  return <Suspense><DeskPage app="review" /></Suspense>;
}
