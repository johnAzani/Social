"use client";

import React from "react";
import { useParams } from "next/navigation";
import ShareLanding from "@/components/ShareLanding";

export default function EventSharePage() {
  const params = useParams<{ id: string }>();
  return <ShareLanding kind="event" id={params?.id || ""} />;
}
