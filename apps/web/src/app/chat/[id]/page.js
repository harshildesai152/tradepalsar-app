"use client";

import { useParams } from "next/navigation";
import ChatLayout from "@/components/chat/ChatLayout";

export default function ConversationPage() {
  const { id } = useParams();
  return <ChatLayout id={id} />;
}
