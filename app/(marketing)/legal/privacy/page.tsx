import type { Metadata } from "next";
import { LegalPage } from "../LegalPage";

export const metadata: Metadata = { title: "Privacy Policy" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="2 December 2026">
      <p className="rounded-xl border border-warn/30 bg-warn/10 p-4 text-sm text-warn">Draft for review by qualified counsel before public launch.</p>
      <h2>What we collect</h2>
      <p>
        Your email, username and the profile details you choose to add; the tasks you complete and the proof you submit; your Spark ledger; and
        coarse location only when a task requires it. Proof photos are stored privately, stripped of EXIF metadata, and deletable by you.
      </p>
      <h2>Your agent</h2>
      <p>
        The EcoSpark agent sees only your own data. Conversations and the facts it chooses to remember are visible to you and deletable at any
        time. AI providers process requests on our behalf and are not permitted to train on your data where the provider offers that control.
      </p>
      <h2>Your rights</h2>
      <p>You can export everything we hold about you, or delete your account, from settings.</p>
    </LegalPage>
  );
}
