/**
 * The tip amounts a Circle post can carry.
 *
 * A Circle post's attached tip is the owner's tip jar on that post: the
 * composer offers these presets, the post record stores the chosen one in
 * `posts.tip_amount_cents`, and a reader's tap opens the usual tip flow
 * preset to the attached amount (paid from their wallet, 90% to the
 * creator, the transaction referencing the post — see
 * `src/app/api/wallet/spend/route.ts`). Presets only, never free amounts:
 * the same four values the tip sheet has always offered, so an attached
 * tip is never a surprising number in a reader's wallet.
 */
export const CIRCLE_TIP_PRESETS_CENTS = [100, 500, 1000, 2500] as const;

export function isCircleTipPreset(cents: number): boolean {
  return (CIRCLE_TIP_PRESETS_CENTS as readonly number[]).includes(cents);
}
