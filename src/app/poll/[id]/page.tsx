"use client";

import React from "react";
import { useParams } from "next/navigation";
import ShareLanding from "@/components/ShareLanding";

export default function PollSharePage() {
  const params = useParams<{ id: string }>();
  return <ShareLanding kind="poll" id={params?.id || ""} />;
}
