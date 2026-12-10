"use client";

import React from "react";
import {
  AtSign,
  Facebook,
  Github,
  Globe,
  Instagram,
  Link2,
  Linkedin,
  MessageCircle,
  Music2,
  Send,
  Youtube,
} from "lucide-react";
import { platformName, prettyUrl, type SocialLink } from "../lib/social-links";

export function PlatformIcon({ name, className }: { name: string; className?: string }) {
  switch (name) {
    case "Instagram":
      return <Instagram className={className} />;
    case "X":
      return <AtSign className={className} />;
    case "TikTok":
      return <Music2 className={className} />;
    case "YouTube":
      return <Youtube className={className} />;
    case "Facebook":
      return <Facebook className={className} />;
    case "LinkedIn":
      return <Linkedin className={className} />;
    case "GitHub":
      return <Github className={className} />;
    case "Telegram":
      return <Send className={className} />;
    case "WhatsApp":
      return <MessageCircle className={className} />;
    case "Website":
      return <Globe className={className} />;
    default:
      return <Link2 className={className} />;
  }
}

/**
 * Instagram-style profile link rows: platform icon + blue tappable URL,
 * one row per link, opening in a new tab.
 */
export default function SocialLinkRows({ links, className = "" }: { links: SocialLink[]; className?: string }) {
  if (!links.length) return null;
  return (
    <div className={`space-y-1 min-w-0 ${className}`}>
      {links.map((l) => {
        const name = platformName(l.url);
        return (
          <a
            key={l.url}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            title={l.label ? `${l.label} · ${name}` : name}
            className="flex items-center gap-2 text-[13px] font-semibold text-[#4f8ff9] hover:underline min-w-0"
          >
            <PlatformIcon name={name} className="w-4 h-4 shrink-0" />
            <span className="truncate">{l.label ? `${l.label} · ${prettyUrl(l.url)}` : prettyUrl(l.url)}</span>
          </a>
        );
      })}
    </div>
  );
}
