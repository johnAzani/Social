"use client";

import React from "react";
import { useParams } from "next/navigation";
import ShareLanding from "@/components/ShareLanding";

export default function QuizSharePage() {
  const params = useParams<{ id: string }>();
  return <ShareLanding kind="quiz" id={params?.id || ""} />;
}
