"use client";

import Link from "next/link";
import { Eye, Globe2, Lock, MapPin, Trophy, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { SettingsPatch, UserSettings, Visibility } from "@/lib/settings/schema";
import { Card, ChoiceCards, Note, SectionHeader, SettingRow, Switch } from "./controls";

const VISIBILITY: { value: Visibility; title: string; body: string; icon: typeof Globe2 }[] = [
  { value: "public", title: "Public", body: "Anyone signed in to EcoSpark sees your full trophy case: stats, activity, achievements and recent actions.", icon: Globe2 },
  { value: "followers", title: "Followers", body: "People who follow you see everything. Everyone else sees your name, tier and cosmetics.", icon: UsersRound },
  { value: "private", title: "Private", body: "Only you see your full profile. Everyone else sees your name, tier and cosmetics.", icon: Lock },
];

export function PrivacySection({
  settings,
  save,
  username,
  hasHome,
  onEditHome,
}: {
  settings: UserSettings;
  save: (patch: SettingsPatch, success?: string) => void;
  username: string;
  hasHome: boolean;
  onEditHome: () => void;
}) {
  const p = settings.privacy;
  return (
    <div className="space-y-5">
      <SectionHeader
        id="settings-privacy-title"
        icon={Eye}
        title="Privacy"
        description="Choose who sees your profile and where you show up. Changes save as you make them."
      />

      <Card
        title="Profile visibility"
        description="Your name, tier and equipped cosmetics are always visible, so people can recognise you on the boards."
        aside={
          <Button asChild variant="secondary" size="sm">
            <Link href={`/u/${username}`}>Preview your profile</Link>
          </Button>
        }
      >
        <ChoiceCards
          name="visibility"
          legend="Profile visibility"
          value={p.visibility}
          onChange={(visibility) =>
            save({ privacy: { visibility } }, `Profile visibility set to ${VISIBILITY.find((v) => v.value === visibility)?.title.toLowerCase()}.`)
          }
          className="lg:grid-cols-3"
          options={VISIBILITY.map((v) => ({ value: v.value, title: v.title, body: v.body, icon: <v.icon className="size-5" aria-hidden /> }))}
        />
      </Card>

      <Card title="Where you appear">
        <div className="divide-y divide-line">
          <SettingRow
            title={
              <span className="flex items-center gap-2">
                <Trophy className="size-4 text-spark" aria-hidden /> Show me on leaderboards
              </span>
            }
            description="Your name and score appear on the weekly, streak and all-time boards. Turn this off to keep off public boards."
            control={({ labelId, descId }) => (
              <Switch
                checked={p.leaderboard}
                labelledBy={labelId}
                describedBy={descId}
                onCheckedChange={(leaderboard) => save({ privacy: { leaderboard } }, leaderboard ? "You're back on the leaderboards." : "You're off the public leaderboards.")}
              />
            )}
          />
          <SettingRow
            title={
              <span className="flex items-center gap-2">
                <MapPin className="size-4 text-accent" aria-hidden /> Show my location light
              </span>
            }
            description="Puts a light on the globe at your rounded home location and shows your country on your profile."
            control={({ labelId, descId }) => (
              <Switch
                checked={p.locationLight}
                labelledBy={labelId}
                describedBy={descId}
                onCheckedChange={(locationLight) => save({ privacy: { locationLight } }, locationLight ? "Your light is on." : "Your light is off. Your country is hidden too.")}
              />
            )}
          />
        </div>
        {p.locationLight && !hasHome && (
          <Note tone="warn" className="mt-4" title="No home location yet">
            Your light can&apos;t appear until you set a rough home location.{" "}
            <button type="button" onClick={onEditHome} className="font-medium text-accent underline-offset-4 hover:underline">
              Set it in Profile
            </button>
            .
          </Note>
        )}
      </Card>

      <Note tone="private" title="What's never shown">
        Your email, exact location, proof photos and AI verification notes are never visible to other people, whatever you choose here.
      </Note>
    </div>
  );
}
