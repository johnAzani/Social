/** Whether leaving Create Post would discard work the person has started. */
export function hasPostComposerDraft(draft: {
  content: string;
  communityId: string;
  mediaCount: number;
  asideMediaCount: number;
  pollOpen: boolean;
  pollOptions: readonly string[];
  hasVoicePreview: boolean;
  recording: boolean;
}): boolean {
  return Boolean(
    draft.content.trim() ||
      draft.communityId ||
      draft.mediaCount > 0 ||
      draft.asideMediaCount > 0 ||
      draft.pollOpen ||
      draft.pollOptions.some((option) => option.trim()) ||
      draft.hasVoicePreview ||
      draft.recording
  );
}
