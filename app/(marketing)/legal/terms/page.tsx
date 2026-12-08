import type { Metadata } from "next";
import { LegalPage } from "../LegalPage";

export const metadata: Metadata = { title: "Terms of Service" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="2 December 2026">
      <p className="rounded-xl border border-warn/30 bg-warn/10 p-4 text-sm text-warn">
        Draft for review. These terms must be reviewed by qualified counsel (spec §3.2) before public launch.
      </p>
      <h2>1. Spark has no monetary value</h2>
      <p>
        Spark is a virtual point awarded for verified activity on EcoSpark. Spark cannot be purchased with money or anything of value, cannot be
        redeemed, exchanged or cashed out for money, gift cards, cryptocurrency or anything of value, and cannot be transferred, sold or gifted
        to another user. The only exchange of Spark between users is the purchase of a cosmetic item through the in-app marketplace.
      </p>
      <h2>2. The Arena</h2>
      <p>
        Arena features (casino-style games, synthetic futures and prediction markets) are entertainment features played with virtual points
        only. They are restricted to users aged 18 or over who have reached the Sapling tier. No prize of monetary value is ever awarded.
        Self-exclusion is available in settings and takes effect immediately.
      </p>
      <h2>3. Verification and fair play</h2>
      <p>
        Task completions may be verified automatically or by a person. Submitting false proof, reusing images, automating the service or
        operating multiple accounts may lead to forfeiture of Spark, restriction or suspension.
      </p>
      <h2>4. Your account</h2>
      <p>You are responsible for activity on your account. You may delete your account at any time; deletion completes after a 30-day grace period.</p>
    </LegalPage>
  );
}
